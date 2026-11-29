// stats.js — weekly store summary and answers to spoken stats questions.

import { round2, inr, num } from './gst.js';
import { invoiceTotals, startOfDay } from './store.js';
import { parseStatsQuery } from './parser.js';
import { ITEM_ALIASES, HSN } from './lexicon.js';

export function rangeBounds(range, now = new Date()) {
  const today = startOfDay(now);
  const back = (n) => { const d = new Date(today); d.setDate(d.getDate() - n); return d; };
  if (range === 'today') return [today, null];
  if (range === 'yesterday') return [back(1), today];
  if (range === 'month') return [back(29), null];
  return [back(6), null]; // week = today + previous 6 days
}

export function summarize(invoices, settings, range = 'week', now = new Date()) {
  const [from, to] = rangeBounds(range, now);
  const list = invoices.filter((inv) => {
    const d = new Date(inv.date);
    return d >= from && (!to || d < to);
  });
  const byItem = new Map();
  let revenue = 0;
  let items = 0;
  for (const inv of list) {
    revenue += invoiceTotals(inv, settings).total;
    for (const it of inv.items) {
      const qty = Number(it.qty) || 0;
      const key = it.name.trim().toLowerCase();
      const e = byItem.get(key) || { name: it.name.trim(), qty: 0, amount: 0, unit: it.unit || 'pcs' };
      e.qty += qty;
      e.amount += qty * (Number(it.rate) || 0);
      byItem.set(key, e);
      items += qty;
    }
  }
  const top = [...byItem.values()].sort((a, b) => b.qty - a.qty || b.amount - a.amount);
  return { range, revenue: round2(revenue), items: round2(items), bills: list.length, top };
}

/** Revenue per day for the last `days` days (oldest first). */
export function dailySeries(invoices, settings, now = new Date(), days = 7) {
  const today = startOfDay(now);
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const from = new Date(today); from.setDate(from.getDate() - i);
    const to = new Date(from); to.setDate(to.getDate() + 1);
    const list = invoices.filter((inv) => { const d = new Date(inv.date); return d >= from && d < to; });
    out.push({
      date: from,
      revenue: round2(list.reduce((s, inv) => s + invoiceTotals(inv, settings).total, 0)),
      bills: list.length,
      today: i === 0,
    });
  }
  return out;
}

const KNOWN_ITEMS = new Set([...Object.keys(HSN), ...Object.values(ITEM_ALIASES).map((v) => v.toLowerCase())]);

/**
 * Structured answer to a stats question ("Is hafte kitne pipe bike?",
 * "இந்த வாரம் எத்தனை பைப் விற்றது?"). The UI words it in the chosen language.
 * kind: 'item' | 'none' | 'empty' | 'top' | 'bills' | 'sales'
 */
export function statsAnswerData(text, invoices, settings, now = new Date(), lang = '') {
  const q = parseStatsQuery(text, lang);
  const s = summarize(invoices, settings, q.range, now);
  const base = { range: q.range, sale: inr(s.revenue), items: num(s.items), bills: s.bills };
  const asked = q.candidates.filter((c) => c.length > 1);
  const match = s.top.filter((e) => {
    const parts = e.name.toLowerCase().split(/\s+/);
    return asked.some((c) => parts.includes(c) || e.name.toLowerCase() === c);
  });
  if (match.length) {
    const label = match.length === 1 ? match[0].name.toLowerCase() : asked.find((c) => match.some((e) => e.name.toLowerCase().includes(c)));
    return { ...base, kind: 'item', qty: num(match.reduce((a, e) => a + e.qty, 0)), label };
  }
  const unknown = asked.find((c) => KNOWN_ITEMS.has(c));
  if (unknown && !q.top) return { ...base, kind: 'none', label: unknown };
  if (!s.bills) return { ...base, kind: 'empty' };
  if (q.top && s.top.length) {
    const [a, b] = s.top;
    return { ...base, kind: 'top', a: a.name, aq: num(a.qty), unit: a.unit, b: b?.name || '', bq: b ? num(b.qty) : '' };
  }
  return { ...base, kind: q.bills ? 'bills' : 'sales' };
}

/** Words a stats answer with a locale's `ans` templates: tt = (key, ...args) => string. */
export function wordAnswer(d, tt) {
  const R = tt(`ans.range.${d.range}`);
  switch (d.kind) {
    case 'item': return tt('ans.item', R, d.qty, d.label, d.items, d.sale);
    case 'none': return tt('ans.none', R, d.label, d.sale);
    case 'empty': return tt('ans.empty', R);
    case 'top': return tt('ans.top', R, d.a, d.aq, d.unit, d.b, d.bq);
    case 'bills': return tt('ans.bills', R, d.bills, d.sale);
    default: return tt('ans.sales', R, d.sale, d.bills, d.items);
  }
}

const ROMAN = {
  range: { today: 'Aaj', yesterday: 'Kal', week: 'Is hafte', month: 'Is mahine' },
  item: (R, q, l, i, s) => `${R} total ${q} ${l} aur ${i} items bike hain, total sale ${s} rupaye.`,
};

/** Hinglish (Roman) wording — matches the brief's example answer. */
export function hinglishAnswer(d) {
  if (d.kind === 'item') return ROMAN.item(ROMAN.range[d.range], d.qty, d.label, d.items, d.sale);
  return '';
}
