// store.js — settings + invoices in localStorage (no backend), plus mock bills.

import { computeTotals, fyLabel } from './gst.js';

const KEY_SETTINGS = 'bolbill.settings.v1';
const KEY_INVOICES = 'bolbill.invoices.v1';
const KEY_SEQ = 'bolbill.seq.v1';
const KEY_PAID = 'bolbill.paid.v1'; // { [id]: true | false } — payment status the shop changed (bills and payables)
const KEY_PAYABLES = 'bolbill.payables.v1'; // money the shop owes suppliers

export const DEFAULT_SETTINGS = {
  shopName: '', gstin: '', address: '', phone: '', upiId: '', homeState: '', uiLang: '', speak: true, sounds: true,
};

function read(key, fallback) {
  try { const v = localStorage.getItem(key); return v ? JSON.parse(v) : fallback; } catch { return fallback; }
}
function write(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode / quota */ }
}

export const loadSettings = () => ({ ...DEFAULT_SETTINGS, ...read(KEY_SETTINGS, {}) });
export const saveSettings = (s) => write(KEY_SETTINGS, s);

// ---------------------------------------------------------------------------
// Mock bills for the last 7 days. Dates are relative to "now", so the weekly
// stats always have data. Totals are chosen so that after the demo order
// "Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST" (₹21,240) the week
// shows 140 pipes, 320 items and ₹68,400 — the numbers from the brief.
const MOCK = [
  // daysAgo, hh, mm, seq, customer, state (null = same as shop), gst%, items
  [6, 11, 20, 31, 'Gupta Hardware', null, 18, [['Pipe', 30, 340, 'pcs', '3917']]],
  [5, 10, 5, 32, 'Verma Kirana Store', null, 5, [['Sugar', 20, 48, 'kg', '1701']]],
  [5, 16, 40, 33, 'Patel Brothers', 'Gujarat', 18, [['Pipe', 40, 360, 'pcs', '3917']]],
  [4, 12, 15, 34, 'Khan Sanitary', null, 18, [['Elbow', 80, 25, 'pcs', '3917'], ['Teflon Tape', 40, 20, 'roll', '3919']]],
  [3, 18, 30, 35, 'Yadav General Store', null, 5, [['Soap', 16, 50, 'pcs', '3401']]],
  [2, 13, 10, 36, 'Singh Builders', null, 18, [['Pipe', 20, 350, 'pcs', '3917']]],
  [1, 17, 45, 37, 'Reddy Constructions', 'Telangana', 18, [['Ball Valve', 20, 150, 'pcs', '8481']]],
  [0, 10, 30, 38, 'Mehta & Sons', null, 18, [['Wall Paint', 4, 250, 'pcs', '3209']]],
];
// Sample bills left on udhaar, so the "to collect" card has something to show on first run.
const MOCK_UNPAID = new Set([33, 35]);

export function startOfDay(d) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function mockInvoices(now = new Date()) {
  return MOCK.map(([ago, hh, mm, seq, customer, state, gstRate, items]) => {
    const d = new Date(now);
    d.setDate(d.getDate() - ago);
    d.setHours(hh, mm, 0, 0);
    if (d > now) d.setTime(Math.max(startOfDay(now).getTime(), now.getTime() - 20 * 60000));
    return {
      id: `mock-${seq}`,
      no: `BB/${fyLabel(d)}/${String(seq).padStart(4, '0')}`,
      date: d.toISOString(),
      customer,
      mobile: '',
      customerState: state,
      gstRate,
      items: items.map(([name, qty, rate, unit, hsn]) => ({ name, qty, rate, unit, hsn })),
      paid: !MOCK_UNPAID.has(seq),
      mock: true,
    };
  });
}

// ---------------------------------------------------------------------------
export const loadInvoices = () => read(KEY_INVOICES, []);

/** User bills + mock bills, newest first, with any payment status the shop changed. */
export function allInvoices(now = new Date()) {
  const paid = read(KEY_PAID, {});
  return [...loadInvoices(), ...mockInvoices(now)]
    .map((inv) => (inv.id in paid ? { ...inv, paid: paid[inv.id] } : inv))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

// Sample supplier dues, so the "To pay" card has something to show on first run.
const MOCK_PAYABLES = [
  // daysAgo, id, supplier, amount
  [4, 'mock-p1', 'Ashirvad Pipes Depot', 12500],
  [2, 'mock-p2', 'Bharat Paints Wholesale', 4200],
];

/** Money the shop owes (own entries + samples), newest first, with paid status applied. */
export function allPayables(now = new Date()) {
  const paid = read(KEY_PAID, {});
  const mocks = MOCK_PAYABLES.map(([ago, id, name, amount]) => {
    const d = startOfDay(now);
    d.setDate(d.getDate() - ago);
    d.setHours(11);
    return { id, name, amount, date: d.toISOString(), paid: false, mock: true };
  });
  return [...read(KEY_PAYABLES, []), ...mocks]
    .map((p) => (p.id in paid ? { ...p, paid: paid[p.id] } : p))
    .sort((a, b) => new Date(b.date) - new Date(a.date));
}

export function addPayable({ name, amount }, now = new Date()) {
  const p = { id: `pay-${now.getTime()}`, name: String(name).trim(), amount: Number(amount), date: now.toISOString(), paid: false };
  const list = read(KEY_PAYABLES, []);
  list.unshift(p);
  write(KEY_PAYABLES, list);
  return p;
}

/** Mark a bill or a payable paid (true) or unpaid (false). */
export function setPaid(id, isPaid) {
  const paid = read(KEY_PAID, {});
  paid[id] = !!isPaid;
  write(KEY_PAID, paid);
}

function nextSeq() {
  const s = read(KEY_SEQ, 38) + 1;
  write(KEY_SEQ, s);
  return s;
}

export function createInvoice(draft, settings, now = new Date()) {
  const inv = {
    id: `inv-${now.getTime()}`,
    no: `BB/${fyLabel(now)}/${String(nextSeq()).padStart(4, '0')}`,
    date: now.toISOString(),
    customer: draft.customer.trim(),
    mobile: String(draft.mobile || '').replace(/\D/g, '').slice(-10),
    customerState: draft.customerState || settings.homeState || '',
    gstRate: Number(draft.gstRate) || 0,
    items: draft.items.map((it) => ({
      name: String(it.name).trim(), qty: Number(it.qty), rate: Number(it.rate), unit: it.unit || 'pcs', hsn: it.hsn || '',
    })),
    homeState: settings.homeState || '',
    paid: !draft.unpaid,
  };
  const list = loadInvoices();
  list.unshift(inv);
  write(KEY_INVOICES, list);
  return inv;
}

/**
 * What the shop has billed before (invoices newest first):
 * rates: item → { rate, unit, hsn } from the latest bill with that item;
 * customers: name → { name, state, mobile, count } (latest details win).
 */
export function memory(invoices) {
  const rates = new Map();
  const customers = new Map();
  for (const inv of invoices) {
    const key = inv.customer.trim().toLowerCase();
    const c = customers.get(key);
    if (!c) {
      customers.set(key, { name: inv.customer.trim(), state: inv.customerState || '', mobile: inv.mobile || '', count: 1 });
    } else {
      c.count += 1;
      if (!c.mobile && inv.mobile) c.mobile = inv.mobile;
      if (!c.state && inv.customerState) c.state = inv.customerState;
    }
    for (const it of inv.items) {
      const k = it.name.trim().toLowerCase();
      if (!rates.has(k) && Number(it.rate) > 0) rates.set(k, { rate: Number(it.rate), unit: it.unit, hsn: it.hsn || '' });
    }
  }
  return { rates, customers };
}

export function resetDemo() {
  try { [KEY_INVOICES, KEY_SEQ, KEY_PAID, KEY_PAYABLES].forEach((k) => localStorage.removeItem(k)); } catch { /* ignore */ }
}

/** Seller state at the time of billing (mock bills follow the current setting). */
export const sellerState = (inv, settings) => (inv.mock ? settings.homeState : inv.homeState ?? settings.homeState) || '';
export const buyerState = (inv, settings) => inv.customerState || sellerState(inv, settings);

export function invoiceTotals(inv, settings) {
  return computeTotals({ ...inv, customerState: buyerState(inv, settings) }, sellerState(inv, settings));
}
