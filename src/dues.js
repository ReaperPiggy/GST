// dues.js — money in both directions.
//   To collect (udhaar): customers owe the shop — unpaid bills, "Sharma ka paisa baaki",
//     "paisa aa gaya", "kiska paisa baaki hai?", WhatsApp reminder with a UPI link.
//   To pay: the shop owes suppliers — "Gupta ko 5000 dene hain", "Gupta ko de diya",
//     "kisko kitna dena hai?".

import { analyze } from './nlp.js';
import { DUE_WORDS, OWE_WORDS } from './lexicon.js';
import { invoiceTotals } from './store.js';
import { round2, inr, upiLink, isValidUpi } from './gst.js';
import { shopName } from './invoice.js';

const set = (s) => new Set(s.split(/\s+/).filter(Boolean));
const PAID_WORDS = set('paid received jama chuka chukaya chukta mila cash nakad naqad');
// "aa gaya" comes out of phrase rewriting as "this gaya"
const DONE_WORDS = set('gaya gayi gaye aaya aayi aaye diya diye this');
const MONEY_WORDS = set('paisa paise payment rupaye rupees rupee money amount');
const ASK_WORDS = set('kiska kiske kiski kis kisko kise kaun kitna kitne kitni who whom how list total sab batao dikhao show');
const THEY_OWE = set('owes owed');
const I_WORDS = set('i we hum humein hamein hume mujhe');
const PAID_TO = set('diya diye chuka chukaya chukta bhar bhara paid'); // with "ko": "Gupta ko de diya"
const NOT_NAME = new Set([...DUE_WORDS, ...OWE_WORDS, ...PAID_WORDS, ...DONE_WORDS, ...MONEY_WORDS, ...ASK_WORDS,
  ...THEY_OWE, ...I_WORDS, ...PAID_TO, ...set('owe mark as bill bills ne hai ho the me my to do'),
  // helper verbs after "have to pay" in regional languages: দিতে হবে, देणे आहे, ଦେବାକୁ ଅଛି, கொடுக்க வேண்டும்…
  ...set('habe hobe ahe ahet aahe aahet achhi parib ventum che chhe ache')]);

export const isUnpaid = (inv) => inv.paid === false;

const tokensOf = (text, lang) => analyze(text, lang).toks;
const wordsOf = (text, lang) => tokensOf(text, lang).filter((t) => t.k === 'w');
const titleCase = (w) => w.charAt(0).toUpperCase() + w.slice(1);

/** Pick the best-matching name from a list of names for the words that were said. */
function matchName(names, text, lang) {
  const said = wordsOf(text, lang).filter((t) => !t.f && !NOT_NAME.has(t.v) && t.v.length >= 3).map((t) => t.v);
  if (!said.length) return null;
  let best = null;
  let bestScore = 0;
  for (const name of names) {
    const parts = name.toLowerCase().split(/[^a-z0-9]+/);
    const score = said.filter((w) => parts.some((p) => p === w || (w.length >= 4 && p.startsWith(w)))).length;
    if (score > bestScore) { bestScore = score; best = name.trim(); }
  }
  return best;
}

// ---------------------------------------------------------------------------
// To collect (customers owe the shop)

/**
 * What a dues sentence means: 'ask' (who owes what), 'paid' (money came in),
 * 'unpaid' (keep it on udhaar) or null (not about dues).
 */
export function duesIntent(text, lang = '') {
  const ws = wordsOf(text, lang).map((t) => t.v);
  const has = (s) => ws.some((w) => s.has(w));
  const due = has(DUE_WORDS) || has(THEY_OWE);
  if (due && has(ASK_WORDS)) return 'ask';
  if (has(PAID_WORDS) || (has(DONE_WORDS) && (has(MONEY_WORDS) || ws.includes('ne')))) return 'paid';
  return due ? 'unpaid' : null;
}

/**
 * The bills a sentence names by customer: "Patel ka paisa aa gaya" → Patel Brothers.
 * 'paid' → all of that customer's unpaid bills; 'unpaid' → their latest bill.
 * Invoices come newest first. Returns { name, bills } or null.
 */
export function billsForName(invoices, text, lang, intent) {
  const best = matchName([...new Set(invoices.map((inv) => inv.customer))], text, lang);
  if (!best) return null;
  const mine = invoices.filter((inv) => inv.customer.trim().toLowerCase() === best.toLowerCase());
  return { name: best, bills: intent === 'paid' ? mine.filter(isUnpaid) : mine.slice(0, 1) };
}

/** Everything still to collect: { total, count, customers: [{ name, total, bills, mobile }] }, biggest first. */
export function duesSummary(invoices, settings = {}) {
  const byName = new Map();
  let total = 0;
  let count = 0;
  for (const inv of invoices) {
    if (!isUnpaid(inv)) continue;
    const amount = invoiceTotals(inv, settings).total;
    total = round2(total + amount);
    count += 1;
    const key = inv.customer.trim().toLowerCase();
    const c = byName.get(key) || { name: inv.customer.trim(), total: 0, bills: [], mobile: '' };
    c.total = round2(c.total + amount);
    c.bills.push(inv);
    if (!c.mobile && inv.mobile) c.mobile = inv.mobile;
    byName.set(key, c);
  }
  return { total, count, customers: [...byName.values()].sort((a, b) => b.total - a.total) };
}

/** WhatsApp reminder for one customer's dues, with a UPI link for the full amount. `tt` = translator. */
export function reminderText(cust, settings, tt) {
  const shop = shopName(settings);
  const nos = cust.bills.map((b) => b.no).join(', ');
  const lines = [tt('remindMsg', cust.name, shop, inr(cust.total), nos)];
  if (isValidUpi(settings.upiId)) {
    const upiId = settings.upiId.trim();
    lines.push('', `UPI: ${upiId} · ₹${inr(cust.total)}`,
      upiLink({ upiId, payeeName: shop, amount: cust.total, note: `Dues ${cust.bills[0].no}` }));
  }
  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// To pay (the shop owes suppliers)

/**
 * "Gupta ko 5000 dene hain" → { action: 'add', amount: 5000, name: 'Gupta' }
 * "kisko kitna dena hai?"   → { action: 'ask' }
 * "Gupta ko de diya"        → { action: 'paid' }
 * Anything else → null. (The caller still treats a sentence with a real item as an order.)
 */
export function payIntent(text, lang = '') {
  const toks = tokensOf(text, lang);
  const ws = toks.filter((t) => t.k === 'w').map((t) => t.v);
  const has = (s) => ws.some((w) => s.has(w));
  const owe = has(OWE_WORDS) || (ws.includes('owe') && has(I_WORDS));
  if (owe && has(ASK_WORDS)) return { action: 'ask' };
  const ko = toks.some((t) => t.k === 'kw' && t.v === 'KO');
  if (!owe && ko && has(PAID_TO)) return { action: 'paid' };
  if (!owe) return null;
  const nums = toks.filter((t) => t.k === 'num').map((t) => t.v);
  const name = toks.filter((t) => t.k === 'w' && !t.f && !NOT_NAME.has(t.v) && t.v.length >= 2).map((t) => titleCase(t.v)).join(' ');
  return { action: 'add', amount: nums.length ? Math.max(...nums) : null, name };
}

/** Supplier named in a sentence → { name, items: their unpaid entries } or null. */
export function payablesForName(list, text, lang) {
  const best = matchName([...new Set(list.map((p) => p.name))], text, lang);
  if (!best) return null;
  return { name: best, items: list.filter((p) => !p.paid && p.name.trim().toLowerCase() === best.toLowerCase()) };
}

/** Everything still to pay: { total, count, suppliers: [{ name, total, items }] }, biggest first. */
export function payablesSummary(list) {
  const byName = new Map();
  let total = 0;
  let count = 0;
  for (const p of list) {
    if (p.paid) continue;
    total = round2(total + p.amount);
    count += 1;
    const key = p.name.trim().toLowerCase();
    const s = byName.get(key) || { name: p.name.trim(), total: 0, items: [] };
    s.total = round2(s.total + p.amount);
    s.items.push(p);
    byName.set(key, s);
  }
  return { total, count, suppliers: [...byName.values()].sort((a, b) => b.total - a.total) };
}
