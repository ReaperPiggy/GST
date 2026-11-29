// stats.js — weekly store summary and short Hinglish answers to voice questions.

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

const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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
      label: i === 0 ? 'Aaj' : DAY[from.getDay()],
      revenue: round2(list.reduce((s, inv) => s + invoiceTotals(inv, settings).total, 0)),
      bills: list.length,
      today: i === 0,
    });
  }
  return out;
}

const RANGE_RO = { today: 'Aaj', yesterday: 'Kal', week: 'Is hafte', month: 'Is mahine' };
const RANGE_HI = { today: 'आज', yesterday: 'कल', week: 'इस हफ्ते', month: 'इस महीने' };
const KNOWN_ITEMS = new Set([...Object.keys(HSN), ...Object.values(ITEM_ALIASES).map((v) => v.toLowerCase())]);

/** "Is hafte kitne pipe bike?" → { roman, hindi } */
export function answerQuestion(text, invoices, settings, now = new Date()) {
  const q = parseStatsQuery(text);
  const s = summarize(invoices, settings, q.range, now);
  const R = RANGE_RO[q.range];
  const H = RANGE_HI[q.range];
  const sale = inr(s.revenue);

  const asked = q.candidates.filter((c) => c.length > 1);
  const match = s.top.filter((e) => {
    const parts = e.name.toLowerCase().split(/\s+/);
    return asked.some((c) => parts.includes(c) || e.name.toLowerCase() === c);
  });
  if (match.length) {
    const qty = num(match.reduce((a, e) => a + e.qty, 0));
    const label = match.length === 1 ? match[0].name.toLowerCase() : asked.find((c) => match.some((e) => e.name.toLowerCase().includes(c)));
    return {
      roman: `${R} total ${qty} ${label} aur ${num(s.items)} items bike hain, total sale ${sale} rupaye.`,
      hindi: `${H} कुल ${qty} ${label} और ${num(s.items)} आइटम बिके हैं, कुल सेल ${sale} रुपये।`,
    };
  }
  const unknown = asked.find((c) => KNOWN_ITEMS.has(c));
  if (unknown && !q.top) {
    return {
      roman: `${R} ${unknown} ki koi sale nahi hui. Total sale ${sale} rupaye.`,
      hindi: `${H} ${unknown} की कोई सेल नहीं हुई। कुल सेल ${sale} रुपये।`,
    };
  }
  if (!s.bills) {
    return { roman: `${R} abhi tak koi bill nahi bana.`, hindi: `${H} अभी तक कोई बिल नहीं बना।` };
  }
  if (q.top && s.top.length) {
    const [a, b] = s.top;
    const next = b ? ` Uske baad ${b.name}, ${num(b.qty)}.` : '';
    const nextHi = b ? ` उसके बाद ${b.name}, ${num(b.qty)}।` : '';
    return {
      roman: `${R} sabse zyada ${a.name} bika — ${num(a.qty)} ${a.unit}.${next}`,
      hindi: `${H} सबसे ज़्यादा ${a.name} बिका, ${num(a.qty)}।${nextHi}`,
    };
  }
  if (q.bills) {
    return {
      roman: `${R} ${s.bills} bill bane, total sale ${sale} rupaye.`,
      hindi: `${H} ${s.bills} बिल बने, कुल सेल ${sale} रुपये।`,
    };
  }
  return {
    roman: `${R} total sale ${sale} rupaye — ${s.bills} bill, ${num(s.items)} items.`,
    hindi: `${H} कुल सेल ${sale} रुपये, ${s.bills} बिल, ${num(s.items)} आइटम।`,
  };
}
