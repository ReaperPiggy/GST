// gst.js — GST maths, money formatting and amount-in-words (Indian system).

export const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

/** Same state → CGST + SGST (half each). Different state → IGST (full rate). */
export const isInterState = (homeState, customerState) => !!(homeState && customerState && homeState !== customerState);

/**
 * @param bill { items:[{qty, rate}], gstRate, customerState }
 * @returns { lines, subtotal, rate, inter, cgst, sgst, igst, tax, total }
 */
export function computeTotals(bill, homeState) {
  const lines = (bill.items || []).map((it) => ({ ...it, amount: round2((Number(it.qty) || 0) * (Number(it.rate) || 0)) }));
  const subtotal = round2(lines.reduce((s, l) => s + l.amount, 0));
  const rate = Number(bill.gstRate) || 0;
  const inter = isInterState(homeState, bill.customerState);
  const igst = inter ? round2((subtotal * rate) / 100) : 0;
  const cgst = inter ? 0 : round2((subtotal * rate) / 200);
  const sgst = cgst;
  const tax = round2(igst + cgst + sgst);
  return { lines, subtotal, rate, inter, cgst, sgst, igst, tax, total: round2(subtotal + tax) };
}

const nf0 = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const nf2 = new Intl.NumberFormat('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** 21240 → "21,240", 1417.5 → "1,417.50" */
export function inr(n) {
  const v = round2(n || 0);
  return Number.isInteger(v) ? nf0.format(v) : nf2.format(v);
}
export const rupees = (n) => `₹${inr(n)}`;

/** Trim trailing zeros: 18 → "18", 2.5 → "2.5" */
export const num = (n) => String(round2(n || 0));

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve',
  'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n) {
  const h = Math.floor(n / 100);
  const r = n % 100;
  const parts = [];
  if (h) parts.push(`${ONES[h]} Hundred`);
  if (r) parts.push(r < 20 ? ONES[r] : `${TENS[Math.floor(r / 10)]}${r % 10 ? ` ${ONES[r % 10]}` : ''}`);
  return parts.join(' ');
}

function intToWords(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 1e7); n %= 1e7;
  const lakh = Math.floor(n / 1e5); n %= 1e5;
  const thousand = Math.floor(n / 1000); n %= 1000;
  if (crore) parts.push(`${intToWords(crore)} Crore`);
  if (lakh) parts.push(`${below1000(lakh)} Lakh`);
  if (thousand) parts.push(`${below1000(thousand)} Thousand`);
  if (n) parts.push(below1000(n));
  return parts.join(' ');
}

/** 21240 → "Rupees Twenty One Thousand Two Hundred Forty Only" */
export function amountInWords(amount) {
  const v = round2(amount || 0);
  const rs = Math.floor(v);
  const paise = Math.round((v - rs) * 100);
  return `Rupees ${intToWords(rs)}${paise ? ` and ${below1000(paise)} Paise` : ''} Only`;
}

/** Indian financial year label for a date: Nov 2026 → "26-27" */
export function fyLabel(date) {
  const d = new Date(date);
  const y = d.getFullYear() % 100;
  const start = d.getMonth() >= 3 ? y : y - 1;
  return `${String(start).padStart(2, '0')}-${String((start + 1) % 100).padStart(2, '0')}`;
}

/** UPI deep link (NPCI spec): upi://pay?pa=…&pn=…&am=…&cu=INR&tn=… */
export function upiLink({ upiId, payeeName, amount, note }) {
  const q = [
    `pa=${encodeURIComponent(upiId.trim())}`,
    `pn=${encodeURIComponent((payeeName || 'Shop').slice(0, 40))}`,
    `am=${round2(amount).toFixed(2)}`,
    'cu=INR',
  ];
  if (note) q.push(`tn=${encodeURIComponent(note.slice(0, 60))}`);
  return `upi://pay?${q.join('&')}`;
}

export const isValidUpi = (s) => /^[a-zA-Z0-9.\-_]{2,256}@[a-zA-Z][a-zA-Z0-9.\-]{1,64}$/.test(String(s || '').trim());
