// history.js — bill history: search, period filter, day groups and CSV export.

import { invoiceTotals, buyerState, startOfDay } from './store.js';
import { round2 } from './gst.js';

/** Start (inclusive) of a period: today, last 7 days (like Store Stats), this calendar month. */
export function periodStart(period, now = new Date()) {
  const today = startOfDay(now);
  if (period === 'today') return today;
  if (period === 'week') { const d = new Date(today); d.setDate(d.getDate() - 6); return d; }
  if (period === 'month') return new Date(today.getFullYear(), today.getMonth(), 1);
  return null; // 'all'
}

/**
 * Filter bills (newest first in, newest first out).
 * q matches customer, bill number, item names or the rounded total ("21240" or "21,240").
 */
export function filterBills(invoices, { q = '', period = 'all', samples = true, unpaid = false } = {}, settings = {}, now = new Date()) {
  const words = String(q).toLowerCase().replace(/[,₹]/g, '').split(/\s+/).filter(Boolean);
  const from = periodStart(period, now);
  return invoices.filter((inv) => {
    if (!samples && inv.mock) return false;
    if (unpaid && inv.paid !== false) return false;
    if (from && new Date(inv.date) < from) return false;
    if (!words.length) return true;
    const total = String(Math.round(invoiceTotals(inv, settings).total));
    const hay = [inv.customer, inv.no, ...inv.items.map((i) => i.name), total].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
}

/** Group bills by calendar day: [{ date, bills, total, tax }], newest day first. */
export function groupByDay(invoices, settings = {}) {
  const groups = [];
  for (const inv of invoices) {
    const day = startOfDay(new Date(inv.date));
    let g = groups[groups.length - 1];
    if (!g || g.date.getTime() !== day.getTime()) {
      g = { date: day, bills: [], total: 0, tax: 0 };
      groups.push(g);
    }
    const tot = invoiceTotals(inv, settings);
    g.bills.push(inv);
    g.total = round2(g.total + tot.total);
    g.tax = round2(g.tax + tot.tax);
  }
  return groups;
}

/** Totals for a list of bills. */
export function sumBills(invoices, settings = {}) {
  return invoices.reduce((s, inv) => {
    const tot = invoiceTotals(inv, settings);
    return { count: s.count + 1, total: round2(s.total + tot.total), tax: round2(s.tax + tot.tax) };
  }, { count: 0, total: 0, tax: 0 });
}

const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV for an accountant / GST filing (UTF-8 with BOM so Excel shows Indian scripts). */
export function billsCsv(invoices, settings = {}) {
  const header = ['Bill No', 'Date', 'Customer', 'Customer State', 'Place of Supply Type', 'Items',
    'Taxable Value', 'CGST', 'SGST', 'IGST', 'GST %', 'Total', 'Payment', 'Sample'];
  const rows = invoices.map((inv) => {
    const tot = invoiceTotals(inv, settings);
    const d = new Date(inv.date);
    const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const items = inv.items.map((i) => `${i.name} x ${i.qty} ${i.unit || ''} @ ${i.rate}`.replace(/\s+/g, ' ').trim()).join('; ');
    return [inv.no, date, inv.customer, buyerState(inv, settings), tot.inter ? 'Inter-state' : 'Intra-state', items,
      tot.subtotal, tot.cgst, tot.sgst, tot.igst, tot.rate, tot.total, inv.paid === false ? 'Unpaid' : 'Paid', inv.mock ? 'yes' : 'no'];
  });
  return `﻿${[header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}
