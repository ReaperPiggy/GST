// invoice.js — GST tax-invoice PDF, UPI link and WhatsApp message for a saved bill.

import { PdfDoc } from './pdf.js';
import { encodeQR, darkRuns } from './qr.js';
import { inr, num, amountInWords, upiLink, isValidUpi } from './gst.js';
import { invoiceTotals, sellerState, buyerState } from './store.js';
import { STATE_CODE } from './lexicon.js';

const INK = '#14213D';
const MUTED = '#5B6474';
const LINE = '#D9DEE7';
const SOFT = '#F2F4F8';
const ACCENT = '#E8590C';

export const shopName = (settings) => settings.shopName?.trim() || 'Mera Store';

export function paymentLink(inv, settings) {
  if (!isValidUpi(settings.upiId)) return null;
  const t = invoiceTotals(inv, settings);
  return upiLink({ upiId: settings.upiId, payeeName: shopName(settings), amount: t.total, note: `Bill ${inv.no}` });
}

const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const stateWithCode = (s) => (s ? `${s}${STATE_CODE[s] ? ` (${STATE_CODE[s]})` : ''}` : '-');

export function buildInvoicePdf(inv, settings) {
  const t = invoiceTotals(inv, settings);
  const doc = new PdfDoc({ title: `Tax Invoice ${inv.no}` });
  const L = 40;
  const R = doc.W - 40;
  const seller = sellerState(inv, settings);
  const buyer = buyerState(inv, settings);

  // --- header ---------------------------------------------------------------
  doc.rect(0, 0, doc.W, 6, { fill: ACCENT });
  doc.text(doc.fit(shopName(settings), 300, 18, true), L, 52, { size: 18, bold: true, color: INK });
  let hy = 68;
  const sellerLines = [
    settings.address?.trim(),
    settings.phone?.trim() && `Phone: ${settings.phone.trim()}`,
    settings.gstin?.trim() && `GSTIN: ${settings.gstin.trim().toUpperCase()}`,
    seller && `State: ${stateWithCode(seller)}`,
  ].filter(Boolean);
  for (const line of sellerLines) {
    for (const part of doc.wrap(line, 290, 9)) { doc.text(part, L, hy, { size: 9, color: MUTED }); hy += 12; }
  }
  doc.text('TAX INVOICE', R, 52, { size: 16, bold: true, color: ACCENT, align: 'right' });
  const meta = [['Invoice No', inv.no], ['Date', fmtDate(inv.date)], ['Place of Supply', stateWithCode(buyer)]];
  meta.forEach(([k, v], i) => {
    doc.text(k, R - 120, 70 + i * 13, { size: 9, color: MUTED, align: 'right' });
    doc.text(doc.fit(v, 115, 9, true), R, 70 + i * 13, { size: 9, bold: true, align: 'right' });
  });

  let y = Math.max(hy, 112) + 8;
  doc.line(L, y, R, y, { color: LINE });

  // --- bill to ----------------------------------------------------------------
  y += 20;
  doc.text('BILL TO', L, y, { size: 8, bold: true, color: MUTED });
  doc.text(doc.fit(inv.customer, 300, 13, true), L, y + 17, { size: 13, bold: true, color: INK });
  const buyerLine = [`State: ${stateWithCode(buyer)}`, inv.mobile && `Mobile: ${inv.mobile}`].filter(Boolean).join('   ');
  doc.text(buyerLine, L, y + 31, { size: 9, color: MUTED });
  const supply = t.inter ? 'Inter-state supply: IGST' : 'Intra-state supply: CGST + SGST';
  const sw = doc.width(supply, 9, true) + 20;
  doc.rect(R - sw, y + 6, sw, 20, { fill: SOFT });
  doc.text(supply, R - sw / 2, y + 19.5, { size: 9, bold: true, color: INK, align: 'center' });
  y += 52;

  // --- items table --------------------------------------------------------------
  const cols = { no: L + 8, item: L + 30, hsn: 300, qty: 385, rate: 465, amt: R - 8 };
  const header = () => {
    doc.rect(L, y, R - L, 22, { fill: INK });
    const o = { size: 9, bold: true, color: '#FFFFFF' };
    doc.text('#', cols.no, y + 14.5, o);
    doc.text('Item', cols.item, y + 14.5, o);
    doc.text('HSN', cols.hsn, y + 14.5, o);
    doc.text('Qty', cols.qty, y + 14.5, { ...o, align: 'right' });
    doc.text('Rate (Rs.)', cols.rate, y + 14.5, { ...o, align: 'right' });
    doc.text('Amount (Rs.)', cols.amt, y + 14.5, { ...o, align: 'right' });
    y += 22;
  };
  header();
  t.lines.forEach((ln, i) => {
    if (y > doc.H - 230) { doc.addPage(); y = 50; header(); }
    if (i % 2 === 1) doc.rect(L, y, R - L, 22, { fill: '#FAFBFC' });
    const o = { size: 10 };
    doc.text(String(i + 1), cols.no, y + 14.5, { ...o, color: MUTED });
    doc.text(doc.fit(ln.name, cols.hsn - cols.item - 10, 10), cols.item, y + 14.5, o);
    doc.text(ln.hsn || '-', cols.hsn, y + 14.5, { ...o, color: MUTED });
    doc.text(`${num(ln.qty)} ${ln.unit || ''}`.trim(), cols.qty, y + 14.5, { ...o, align: 'right' });
    doc.text(inr(ln.rate), cols.rate, y + 14.5, { ...o, align: 'right' });
    doc.text(inr(ln.amount), cols.amt, y + 14.5, { ...o, align: 'right' });
    y += 22;
    doc.line(L, y, R, y, { color: LINE, lw: 0.5 });
  });

  // --- totals ----------------------------------------------------------------------
  y += 14;
  const tx = 330;
  const rows = [['Taxable Value', t.subtotal]];
  if (t.inter) rows.push([`IGST @ ${num(t.rate)}%`, t.igst]);
  else rows.push([`CGST @ ${num(t.rate / 2)}%`, t.cgst], [`SGST @ ${num(t.rate / 2)}%`, t.sgst]);
  const topOfTotals = y;
  rows.forEach(([k, v]) => {
    doc.text(k, tx, y + 4, { size: 10, color: MUTED });
    doc.text(inr(v), cols.amt, y + 4, { size: 10, align: 'right' });
    y += 18;
  });
  doc.rect(tx - 10, y - 6, R - tx + 10, 30, { fill: '#FFF1E8' });
  doc.text('Grand Total', tx, y + 13, { size: 12, bold: true, color: INK });
  doc.text(`Rs. ${inr(t.total)}`, cols.amt, y + 13, { size: 14, bold: true, color: INK, align: 'right' });
  y += 34;

  // amount in words (left of totals)
  doc.text('Amount in words', L, topOfTotals + 4, { size: 8, bold: true, color: MUTED });
  doc.wrap(amountInWords(t.total), 260, 10).forEach((line, i) => doc.text(line, L, topOfTotals + 20 + i * 13, { size: 10 }));
  doc.text(`Total tax: Rs. ${inr(t.tax)}`, L, topOfTotals + 62, { size: 9, color: MUTED });

  // --- UPI QR ---------------------------------------------------------------------
  y = Math.max(y, topOfTotals + 80) + 16;
  const link = paymentLink(inv, settings);
  if (link) {
    const qr = encodeQR(link);
    const box = 118;
    const m = box / (qr.size + 8);
    doc.rect(L, y, box, box, { fill: '#FFFFFF', stroke: LINE });
    for (const r of darkRuns(qr)) doc.rect(L + (r.x + 4) * m, y + (r.y + 4) * m, r.w * m + 0.02, m + 0.02, { fill: '#000000' });
    doc.text('Scan & pay with any UPI app', L + box + 16, y + 30, { size: 11, bold: true, color: INK });
    doc.text(`UPI ID: ${settings.upiId.trim()}`, L + box + 16, y + 48, { size: 10 });
    doc.text(`Amount: Rs. ${inr(t.total)}`, L + box + 16, y + 64, { size: 10 });
    doc.text('GPay / PhonePe / Paytm / BHIM', L + box + 16, y + 80, { size: 9, color: MUTED });
  }

  // --- signature + footer -----------------------------------------------------------
  const sy = y + 96;
  doc.text(`For ${shopName(settings)}`, R, sy, { size: 10, bold: true, align: 'right' });
  doc.line(R - 140, sy + 30, R, sy + 30, { color: LINE });
  doc.text('Authorised Signatory', R, sy + 42, { size: 9, color: MUTED, align: 'right' });
  doc.line(L, doc.H - 52, R, doc.H - 52, { color: LINE });
  doc.text('This is a computer-generated invoice.', L, doc.H - 36, { size: 8, color: MUTED });
  doc.text('Made with BolBill', R, doc.H - 36, { size: 8, color: MUTED, align: 'right' });
  return doc.toBlob();
}

/** WhatsApp-ready text summary of a bill, in the app language ('en' | 'hi'). */
export function shareText(inv, settings, lang = 'en') {
  const t = invoiceTotals(inv, settings);
  const lines = [
    `*Tax Invoice ${inv.no}*`,
    `${shopName(settings)} → ${inv.customer}`,
    '',
    ...t.lines.map((l) => `${num(l.qty)} × ${l.name} @ ₹${inr(l.rate)} = ₹${inr(l.amount)}`),
    '',
    `Taxable: ₹${inr(t.subtotal)}`,
    t.inter ? `IGST ${num(t.rate)}%: ₹${inr(t.igst)}` : `CGST ${num(t.rate / 2)}%: ₹${inr(t.cgst)} | SGST ${num(t.rate / 2)}%: ₹${inr(t.sgst)}`,
    `*Total: ₹${inr(t.total)}*`,
  ];
  const hi = lang === 'hi';
  if (isValidUpi(settings.upiId)) lines.push('', `${hi ? 'UPI से भुगतान करें' : 'Pay by UPI'}: ${settings.upiId.trim()}`);
  lines.push('', hi ? 'धन्यवाद! 🙏' : 'Thank you! 🙏');
  return lines.join('\n');
}
