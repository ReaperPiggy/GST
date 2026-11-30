// dues.js — udhaar (credit): which bills are unpaid, who owes how much,
// voice commands ("Sharma ka paisa baaki", "paisa aa gaya", "kiska paisa baaki hai?")
// and the WhatsApp reminder with a UPI link.

import { analyze } from './nlp.js';
import { DUE_WORDS } from './lexicon.js';
import { invoiceTotals } from './store.js';
import { round2, inr, upiLink, isValidUpi } from './gst.js';
import { shopName } from './invoice.js';

const set = (s) => new Set(s.split(/\s+/).filter(Boolean));
const PAID_WORDS = set('paid received jama chuka chukaya chukta mila cash nakad naqad');
// "aa gaya" comes out of phrase rewriting as "this gaya"
const DONE_WORDS = set('gaya gayi gaye aaya aayi aaye diya diye this');
const MONEY_WORDS = set('paisa paise payment rupaye rupees rupee money amount');
const ASK_WORDS = set('kiska kiske kiski kis kaun kitna kitne kitni who whom how list total sab batao dikhao show');
const OWE_WORDS = set('owe owes owed');
const NOT_NAME = new Set([...DUE_WORDS, ...PAID_WORDS, ...DONE_WORDS, ...MONEY_WORDS, ...ASK_WORDS, ...OWE_WORDS,
  ...set('mark as bill bills ne hai ho gaya the me my')]);

export const isUnpaid = (inv) => inv.paid === false;

const wordsOf = (text, lang) => analyze(text, lang).toks.filter((t) => t.k === 'w');

/**
 * What a dues sentence means: 'ask' (who owes what), 'paid' (money came in),
 * 'unpaid' (keep it on udhaar) or null (not about dues).
 */
export function duesIntent(text, lang = '') {
  const ws = wordsOf(text, lang).map((t) => t.v);
  const has = (s) => ws.some((w) => s.has(w));
  const due = has(DUE_WORDS) || has(OWE_WORDS);
  if (due && has(ASK_WORDS)) return 'ask';
  if (has(PAID_WORDS) || (has(DONE_WORDS) && has(MONEY_WORDS))) return 'paid';
  return due ? 'unpaid' : null;
}

/**
 * The bills a sentence names by customer: "Patel ka paisa aa gaya" → Patel Brothers.
 * 'paid' → all of that customer's unpaid bills; 'unpaid' → their latest bill.
 * Invoices come newest first. Returns { name, bills } or null.
 */
export function billsForName(invoices, text, lang, intent) {
  const said = wordsOf(text, lang).filter((t) => !t.f && !NOT_NAME.has(t.v) && t.v.length >= 3).map((t) => t.v);
  if (!said.length) return null;
  let best = null;
  let bestScore = 0;
  for (const inv of invoices) {
    const parts = inv.customer.toLowerCase().split(/[^a-z0-9]+/);
    const score = said.filter((w) => parts.some((p) => p === w || (w.length >= 4 && p.startsWith(w)))).length;
    if (score > bestScore) { bestScore = score; best = inv.customer.trim(); }
  }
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
