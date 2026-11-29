// parser.js — understands three kinds of utterances:
//   1. a new order      "Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST"
//   2. an edit command  "Quantity 60 kar do", "GST 12 percent", "Wapas suno", "Haan confirm"
//   3. a stats question "Is hafte kitne pipe bike?"

import { analyze, isKw } from './nlp.js';
import { ITEM_ALIASES, HSN, BUSINESS_WORDS } from './lexicon.js';

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s);

// ---------------------------------------------------------------------------
// Names
const INCH = { 0.25: '1/4', 0.5: '1/2', 0.75: '3/4' };
function sizeLabel(w) {
  const m = /^(\d+(?:\.\d+)?)inch$/.exec(w);
  if (!m) return null;
  const v = parseFloat(m[1]);
  return `${INCH[v] ?? v}"`;
}

/** Hinglish words → clean invoice item name: ["cheeni"] → "Sugar", ["pvc","pipes"] → "PVC Pipe". */
export function itemName(ws) {
  return ws.map((w) => {
    const size = sizeLabel(w);
    if (size) return size;
    if (ITEM_ALIASES[w]) return ITEM_ALIASES[w];
    // regional plurals: Telugu -lu, Tamil -kal, Kannada -galu, Bengali -gulo
    const plural = /(ulu|lu|galu|gal|kal|gulo|guli)$/.exec(w);
    if (plural && ITEM_ALIASES[w.slice(0, -plural[1].length)]) return ITEM_ALIASES[w.slice(0, -plural[1].length)];
    if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) {
      const one = w.slice(0, -1);
      return ITEM_ALIASES[one] || cap(one);
    }
    return cap(w);
  }).join(' ');
}

export function hsnFor(name) {
  const parts = String(name || '').toLowerCase().split(/\s+/).filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i--) if (HSN[parts[i]]) return HSN[parts[i]];
  return '';
}

// ---------------------------------------------------------------------------
// Token helpers
function step(toks, i, used, dir) {
  for (let j = i + dir; j >= 0 && j < toks.length; j += dir) {
    const t = toks[j];
    if (used.has(j) || t.k === 'sep' || (t.k === 'w' && t.f)) continue;
    return j;
  }
  return -1;
}
const nextIdx = (toks, i, used) => step(toks, i, used, 1);
const prevIdx = (toks, i, used) => step(toks, i, used, -1);

// ---------------------------------------------------------------------------
// GST: "18% GST", "18 percent", "GST 18", "atharah pratishat", "bina GST" (0), "IGST 18"
function extractGst(toks, used, flags) {
  let gst = flags.has('nogst') ? 0 : null;
  let inter = flags.has('inter');
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    if (used.has(i)) continue;
    if (isKw(t, 'IGST')) inter = true;
    if (t.k === 'num' && t.v <= 40) {
      const n = nextIdx(toks, i, used);
      if (isKw(toks[n], 'PCT', 'GST', 'IGST')) {
        gst = t.v; used.add(i); used.add(n);
        if (isKw(toks[n], 'IGST')) inter = true;
        const n2 = nextIdx(toks, n, used);
        if (isKw(toks[n], 'PCT') && isKw(toks[n2], 'GST', 'IGST')) {
          used.add(n2);
          if (isKw(toks[n2], 'IGST')) inter = true;
        }
        continue;
      }
    }
    if (isKw(t, 'GST', 'IGST')) {
      const n = nextIdx(toks, i, used);
      const N = toks[n];
      if (N && N.k === 'num' && N.v <= 40) {
        const A = toks[nextIdx(toks, n, used)];
        // "GST, 50 pipe" — that number belongs to an item, not to GST
        if (isKw(A, 'RS', 'EACH') || (A && (A.k === 'unit' || (A.k === 'w' && !A.f)))) continue;
        gst = N.v; used.add(i); used.add(n);
        if (isKw(A, 'PCT')) used.add(toks.indexOf(A));
      }
    }
  }
  toks.forEach((t, i) => { if (isKw(t, 'GST', 'IGST', 'PCT')) used.add(i); });
  return { gst, inter };
}

// ---------------------------------------------------------------------------
// Customer
function spanToName(toks, idxs) {
  const ws = [];
  let state = null;
  idxs.forEach((ix, q) => {
    const t = toks[ix];
    if (t.k === 'state') {
      const nx = toks[idxs[q + 1]];
      if (nx && nx.k === 'w' && !nx.f) ws.push({ v: t.v, keep: true }); // "Punjab Hardware"
      else state = t.v; // "Patel Brothers, Gujarat wale"
    } else if (isKw(t, 'AND')) ws.push({ v: '&', f: true });
    else if (t.k === 'w') ws.push(t);
  });
  while (ws.length && ws[0].f) ws.shift();
  while (ws.length && ws[ws.length - 1].f) ws.pop();
  const name = ws.map((w) => (w.v === '&' || w.keep ? w.v : cap(w.v))).join(' ');
  return { name, state };
}

const nameable = (u) => u.k === 'w' || u.k === 'state' || isKw(u, 'AND', 'CUSTOMER');

function extractCustomer(toks, used) {
  // 1. "<name> ko …" / "<name> ke liye …" / "<name> ka bill …"
  for (let m = 0; m < toks.length; m++) {
    const t = toks[m];
    if (!(isKw(t, 'KO') || (t.k === 'flag' && t.v === 'forb'))) continue;
    const idxs = [];
    for (let j = m - 1; j >= 0 && !used.has(j); j--) {
      if (nameable(toks[j]) || toks[j].k === 'sep') idxs.unshift(j); else break;
    }
    const res = spanToName(toks, idxs);
    if (res.name) { idxs.forEach((j) => used.add(j)); used.add(m); return res; }
  }
  // 2. "bill for <name>" / "customer <name>" / "naam <name>"
  for (let m = 0; m < toks.length; m++) {
    if (!isKw(toks[m], 'FORA', 'CUSTOMER')) continue;
    const idxs = [];
    for (let j = m + 1; j < toks.length && !used.has(j) && nameable(toks[j]); j++) idxs.push(j);
    const res = spanToName(toks, idxs);
    if (res.name) { idxs.forEach((j) => used.add(j)); used.add(m); return res; }
  }
  // 3. leading business-like phrase: "Sharma Traders, 50 pipe …"
  const idxs = [];
  for (let j = 0; j < toks.length && nameable(toks[j]); j++) idxs.push(j);
  const ws = idxs.map((j) => toks[j]).filter((t) => t.k === 'w' && !t.f);
  const after = toks[idxs.length];
  const looksLikeName = ws.some((t) => BUSINESS_WORDS.has(t.v))
    || (after && after.k === 'sep' && ws.length && !ws.some((t) => ITEM_ALIASES[t.v] || HSN[t.v]));
  if (ws.length && looksLikeName) {
    const res = spanToName(toks, idxs);
    if (res.name) { idxs.forEach((j) => used.add(j)); return res; }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Items: quantity + name + rate, several items allowed ("… aur 20 elbow 25 rupaye")
function numRole(toks, i, used) {
  const P = toks[prevIdx(toks, i, used)];
  const N = toks[nextIdx(toks, i, used)];
  if (isKw(N, 'RS', 'EACH')) return 'rate';
  if (N && (N.k === 'unit' || (N.k === 'w' && !N.f))) return 'qty';
  if (isKw(P, 'RS', 'RATE', 'EACH')) return 'rate';
  if (isKw(P, 'QTY')) return 'qty';
  return '?';
}

function buildItems(toks, used) {
  const items = [];
  const fresh = () => ({ words: [], qty: null, rate: null, unit: '' });
  let cur = null;
  const flush = () => {
    if (cur && (cur.qty != null || cur.rate != null || cur.words.length)) items.push(cur);
    cur = null;
  };
  toks.forEach((t, i) => {
    if (used.has(i)) return;
    if (t.k === 'num') {
      const role = numRole(toks, i, used);
      cur = cur || fresh();
      if (role === 'rate') {
        if (cur.rate == null) cur.rate = t.v; else { flush(); cur = fresh(); cur.rate = t.v; }
      } else if (role === 'qty') {
        if (cur.qty == null) cur.qty = t.v; else { flush(); cur = fresh(); cur.qty = t.v; }
      } else if (cur.qty == null) cur.qty = t.v;
      else if (cur.rate == null) cur.rate = t.v;
      else { flush(); cur = fresh(); cur.qty = t.v; }
    } else if (isKw(t, 'AND')) {
      flush();
    } else if (t.k === 'unit') {
      cur = cur || fresh();
      if (!cur.unit) cur.unit = t.v;
    } else if (t.k === 'w' && !t.f) {
      cur = cur || fresh();
      if (cur.qty != null && cur.rate != null && cur.words.length) { flush(); cur = fresh(); }
      cur.words.push(t.v);
    }
  });
  flush();
  return items.map((it) => {
    const name = itemName(it.words);
    return { name, qty: it.qty, rate: it.rate, unit: it.unit || 'pcs', hsn: hsnFor(name) };
  });
}

function parseTokens(toks, flags, text) {
  const used = new Set();
  const { gst, inter } = extractGst(toks, used, flags);
  const cust = extractCustomer(toks, used);
  let state = cust?.state || null;
  toks.forEach((t, i) => {
    if (used.has(i)) return;
    if (t.k === 'state') { state = state || t.v; used.add(i); }
    if (t.k === 'flag' || isKw(t, 'KO', 'YES', 'NO', 'CUSTOMER', 'ITEM', 'STATE')) used.add(i);
  });
  return {
    customer: cust?.name || '',
    customerState: state,
    gstRate: gst,
    inter,
    items: buildItems(toks, used),
    transcript: String(text || '').trim(),
  };
}

/** Parse a spoken order into invoice fields. `lang` = app language code ('ta', 'hi', …). */
export function parseOrder(text, lang = '') {
  const { toks, flags } = analyze(text, lang);
  return parseTokens(toks, flags, text);
}

/** How complete a parse is — used to pick the best of the recogniser's alternatives. */
export function scoreOrder(o) {
  return (o.customer ? 2 : 0) + (o.gstRate != null ? 2 : 0)
    + o.items.reduce((s, it) => s + (it.name ? 1 : 0) + (it.qty != null ? 1 : 0) + (it.rate != null ? 1 : 0), 0);
}

// ---------------------------------------------------------------------------
// Edit commands while the confirmation card is open.
function targetItem(toks, draft, awaiting) {
  const said = new Set(toks.filter((t) => t.k === 'w' && !t.f).map((t) => itemName([t.v]).toLowerCase()));
  const idx = draft.items.findIndex((it) => it.name && it.name.toLowerCase().split(' ').some((p) => said.has(p)));
  if (idx >= 0) return idx;
  if (awaiting && awaiting.index != null) return awaiting.index;
  return 0;
}

function numberNear(toks, i, used, stopAt) {
  for (let j = i + 1; j < toks.length && !stopAt(toks[j]); j++) if (toks[j].k === 'num' && !used.has(j)) return toks[j].v;
  for (let j = i - 1; j >= 0 && !stopAt(toks[j]); j--) if (toks[j].k === 'num' && !used.has(j)) return toks[j].v;
  return null;
}

/**
 * Interpret a follow-up utterance against the open draft.
 * Returns { action: 'confirm' | 'cancel' | 'rerecord' | 'replace' | 'append' | 'patch' | 'none', … }
 */
export function interpretCommand(text, draft, awaiting = null, lang = '') {
  const { toks, flags } = analyze(text, lang);
  const nums = toks.filter((t) => t.k === 'num');
  const solid = toks.filter((t) => t.k !== 'sep' && !(t.k === 'w' && t.f));
  const isField = (t) => isKw(t, 'QTY', 'RATE', 'CUSTOMER', 'ITEM', 'STATE');
  const hasField = toks.some(isField);

  if (flags.has('rerecord') && !nums.length) return { action: 'rerecord' };
  if (!nums.length && !hasField && solid.length && solid.length <= 3) {
    if (solid.some((t) => isKw(t, 'NO'))) return { action: 'cancel' };
    if (solid.some((t) => isKw(t, 'YES'))) return { action: 'confirm' };
  }

  const order = parseTokens(toks, flags, text);
  const complete = order.items.filter((it) => it.qty != null && (it.rate != null || it.name));
  if (order.customer && complete.length) return { action: 'replace', order };
  const first = toks.find((t) => t.k !== 'sep');
  const appendish = first && (isKw(first, 'AND') || (first.k === 'w' && /^(add|jodo|jod|plus)$/.test(first.v)));
  if (appendish && complete.length) return { action: 'append', items: complete, gstRate: order.gstRate };

  // Answer to "Customer ka naam kya hai?"
  if (awaiting?.field === 'customer' && !nums.length && !hasField) {
    const res = spanToName(toks, toks.map((_, i) => i).filter((i) => nameable(toks[i])));
    if (res.name) return { action: 'patch', patch: { customer: res.name, ...(res.state ? { customerState: res.state } : {}), items: [] } };
  }

  const used = new Set();
  const { gst, inter } = extractGst(toks, used, flags);
  const patch = {};
  const items = {};
  const setItem = (idx, key, val) => { items[idx] = { ...(items[idx] || {}), [key]: val }; };
  const target = targetItem(toks, draft, awaiting);

  toks.forEach((t, i) => {
    if (!isField(t)) return;
    if (t.v === 'QTY' || t.v === 'RATE') {
      const v = numberNear(toks, i, used, isField);
      if (v != null) setItem(target, t.v === 'QTY' ? 'qty' : 'rate', v);
    } else if (t.v === 'CUSTOMER' || t.v === 'ITEM') {
      const idxs = [];
      for (let j = i + 1; j < toks.length && (nameable(toks[j]) || toks[j].k === 'sep') && !isField(toks[j]); j++) idxs.push(j);
      const { name } = spanToName(toks, idxs);
      if (!name) return;
      if (t.v === 'CUSTOMER') patch.customer = name;
      else setItem(target, 'name', itemName(name.toLowerCase().split(' ')));
    }
  });
  if (gst != null) patch.gstRate = gst;
  const st = toks.find((t) => t.k === 'state');
  if (st) patch.customerState = st.v;
  if (inter && !st) patch.needState = true;

  if (!Object.keys(patch).length && !Object.keys(items).length && awaiting) {
    const n = nums.find((t) => !used.has(toks.indexOf(t)));
    const words = toks.filter((t) => t.k === 'w' && !t.f).map((t) => t.v);
    if (awaiting.field === 'gst' && n && n.v <= 40) patch.gstRate = n.v;
    if (awaiting.field === 'qty' && n) setItem(awaiting.index, 'qty', n.v);
    if (awaiting.field === 'rate' && n) setItem(awaiting.index, 'rate', n.v);
    if (awaiting.field === 'item' && words.length) setItem(awaiting.index, 'name', itemName(words));
  }

  if (!Object.keys(patch).length && !Object.keys(items).length) {
    if (order.customer) patch.customer = order.customer;
    if (order.items.length === 1) {
      const it = order.items[0];
      if (it.qty != null) setItem(target, 'qty', it.qty);
      if (it.rate != null) setItem(target, 'rate', it.rate);
      if (it.name) setItem(target, 'name', it.name);
    }
  }

  const itemPatches = Object.entries(items).map(([index, p]) => ({ index: +index, ...p }));
  if (!Object.keys(patch).length && !itemPatches.length) return { action: 'none' };
  return { action: 'patch', patch: { ...patch, items: itemPatches } };
}

// ---------------------------------------------------------------------------
// Store statistics questions
const Q_WORDS = new Set(`kitna kitne kitni kitnaa kya kaun kaunsa konsa sabse how what which bika bike biki
  bikri becha beche sold sale sales kamai revenue report hafte hafta week weekly mahine mahina month today
  aaj zyada jyada jada top most batao bataiye bata bolo dikhao items`.split(/\s+/));

export function isStatsQuestion(text, lang = '') {
  const { toks } = analyze(text, lang);
  if (toks.some((t) => isKw(t, 'KO', 'RS') || (t.k === 'flag' && t.v === 'forb'))) return false;
  return toks.some((t) => t.k === 'w' && Q_WORDS.has(t.v));
}

export function parseStatsQuery(text, lang = '') {
  const { toks } = analyze(text, lang);
  const ws = toks.filter((t) => t.k === 'w').map((t) => t.v);
  const has = (...xs) => xs.some((x) => ws.includes(x));
  return {
    range: has('aaj', 'today', 'todays') ? 'today' : has('kal', 'yesterday') ? 'yesterday' : has('mahine', 'mahina', 'month') ? 'month' : 'week',
    top: has('sabse', 'top', 'most', 'zyada', 'jyada', 'jada'),
    bills: has('bill', 'bills', 'invoice', 'invoices'),
    candidates: toks.filter((t) => t.k === 'w' && !t.f && !Q_WORDS.has(t.v)).map((t) => itemName([t.v]).toLowerCase()),
  };
}
