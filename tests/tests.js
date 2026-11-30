// tests.js — in-browser test suite. Open /tests.html (no tooling needed).

import { parseOrder, interpretCommand, isStatsQuestion } from '../src/parser.js';
import { translit } from '../src/nlp.js';
import { computeTotals, amountInWords, inr, upiLink } from '../src/gst.js';
import { mockInvoices, memory } from '../src/store.js';
import { summarize, statsAnswerData, wordAnswer, hinglishAnswer } from '../src/stats.js';
import { encodeQR } from '../src/qr.js';
import { buildInvoicePdf } from '../src/invoice.js';
import { pickVoice } from '../src/voice.js';
import { LOCALES } from '../src/locales.js';
import { tIn, LANG_CODES } from '../src/i18n.js';
import { filterBills, groupByDay, sumBills, billsCsv, periodStart } from '../src/history.js';
import {
  duesIntent, billsForName, duesSummary, reminderText, payIntent, payablesForName, payablesSummary,
} from '../src/dues.js';

const results = [];
function test(name, fn) {
  try {
    fn();
    results.push({ name, ok: true });
  } catch (err) {
    results.push({ name, ok: false, err: err.message });
  }
}
function eq(actual, expected, label = '') {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) throw new Error(`${label} expected ${e}, got ${a}`);
}
const item = (o, i = 0) => {
  const it = o.items[i] || {};
  return { name: it.name, qty: it.qty, rate: it.rate };
};

// --- orders ------------------------------------------------------------------
test('Hinglish order from the brief', () => {
  const o = parseOrder('Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST.');
  eq(o.customer, 'Sharma Traders', 'customer');
  eq(item(o), { name: 'Pipe', qty: 50, rate: 360 });
  eq(o.gstRate, 18, 'gst');
});
test('Devanagari recogniser output', () => {
  const o = parseOrder('शर्मा ट्रेडर्स को 50 पाइप 360 रुपए each 18% जीएसटी');
  eq(o.customer, 'Sharma Traders', 'customer');
  eq(item(o), { name: 'Pipe', qty: 50, rate: 360 });
  eq(o.gstRate, 18, 'gst');
});
test('Spoken Hindi numbers (Roman)', () => {
  const o = parseOrder('Sharma Traders ko pachaas pipe saade teen sau rupaye har ek, atharah percent GST');
  eq(item(o), { name: 'Pipe', qty: 50, rate: 350 });
  eq(o.gstRate, 18, 'gst');
});
test('Spoken Hindi numbers (Devanagari)', () => {
  const o = parseOrder('शर्मा ट्रेडर्स को पचास पाइप साढ़े तीन सौ रुपये हर एक अठारह प्रतिशत जीएसटी');
  eq(o.customer, 'Sharma Traders', 'customer');
  eq(item(o), { name: 'Pipe', qty: 50, rate: 350 });
  eq(o.gstRate, 18, 'gst');
});
test('Two items, units, "ke liye"', () => {
  const o = parseOrder('Gupta Hardware ke liye 20 bori cement 380 rupaye aur 50 elbow 25 rupaye each, 18 percent GST');
  eq(o.customer, 'Gupta Hardware', 'customer');
  eq(item(o, 0), { name: 'Cement', qty: 20, rate: 380 });
  eq(o.items[0].unit, 'bag', 'unit');
  eq(item(o, 1), { name: 'Elbow', qty: 50, rate: 25 });
  eq(o.gstRate, 18);
});
test('Customer state → inter-state', () => {
  const o = parseOrder('Patel Brothers Gujarat wale ko 40 pipe 360 rupaye, GST 18');
  eq(o.customer, 'Patel Brothers', 'customer');
  eq(o.customerState, 'Gujarat', 'state');
  eq(o.gstRate, 18, 'gst');
});
test('Missing GST stays null (asked as follow-up)', () => {
  const o = parseOrder('Verma Kirana ko 10 kilo cheeni 48 rupaye kilo');
  eq(o.customer, 'Verma Kirana');
  eq(item(o), { name: 'Sugar', qty: 10, rate: 48 });
  eq(o.items[0].unit, 'kg');
  eq(o.gstRate, null, 'gst');
});
test('Missing customer stays empty', () => {
  const o = parseOrder('50 pipe 360 rupaye each 18% GST');
  eq(o.customer, '');
  eq(item(o), { name: 'Pipe', qty: 50, rate: 360 });
});
test('"do sau", "&", bina GST', () => {
  const o = parseOrder('Mehta and Sons ko do sau elbow pandrah rupaye, bina GST');
  eq(o.customer, 'Mehta & Sons');
  eq(item(o), { name: 'Elbow', qty: 200, rate: 15 });
  eq(o.gstRate, 0);
});
test('Rate before quantity, "ke naam", compound number', () => {
  const o = parseOrder('ek bill banao Singh Builders ke naam, 1 hazaar 2 sau 50 rupaye ke rate se 3 sariya, 12% GST');
  eq(o.customer, 'Singh Builders');
  eq(item(o), { name: 'Sariya', qty: 3, rate: 1250 });
  eq(o.gstRate, 12);
});
test('Hindi number words', () => {
  const q = (s) => parseOrder(`${s} pipe`).items[0].qty;
  eq(q('saade teen sau'), 350, 'saade teen sau');
  eq(q('teen sau pachaas'), 350, 'teen sau pachaas');
  eq(q('dedh sau'), 150, 'dedh sau');
  eq(q('paune do sau'), 175, 'paune do sau');
  eq(q('ek hazaar do sau'), 1200, 'ek hazaar do sau');
  eq(q('twenty five'), 25, 'twenty five');
  eq(q('साढ़े 300'), 350, 'साढ़े 300');
  eq(q('ढाई सौ'), 250, 'ढाई सौ');
});
test('Sizes are part of the item name', () => {
  const o = parseOrder('Khan Sanitary ko 30 pipe 4 inch 210 rupaye, 18% GST');
  eq(item(o), { name: 'Pipe 4"', qty: 30, rate: 210 });
});

// --- edit commands -------------------------------------------------------------
const draft = { customer: 'Sharma Traders', gstRate: 18, items: [{ name: 'Pipe', qty: 50, rate: 360 }] };
test('"Quantity 60 kar do"', () => {
  eq(interpretCommand('Quantity 60 kar do', draft), { action: 'patch', patch: { items: [{ index: 0, qty: 60 }] } });
});
test('"क्वांटिटी 60 कर दो"', () => {
  eq(interpretCommand('क्वांटिटी 60 कर दो', draft).patch.items, [{ index: 0, qty: 60 }]);
});
test('"pipe ka rate 400"', () => {
  eq(interpretCommand('pipe ka rate 400', draft).patch.items, [{ index: 0, rate: 400 }]);
});
test('"GST 12 percent kar do"', () => {
  eq(interpretCommand('GST 12 percent kar do', draft).patch.gstRate, 12);
});
test('"customer ka naam Verma Stores kar do"', () => {
  eq(interpretCommand('customer ka naam Verma Stores kar do', draft).patch.customer, 'Verma Stores');
});
test('"Wapas suno" → re-record', () => eq(interpretCommand('Wapas suno', draft).action, 'rerecord'));
test('"वापस सुनो" → re-record', () => eq(interpretCommand('वापस सुनो', draft).action, 'rerecord'));
test('"Haan confirm karo" → confirm', () => eq(interpretCommand('Haan confirm karo', draft).action, 'confirm'));
test('"cancel" → cancel', () => eq(interpretCommand('cancel kar do', draft).action, 'cancel'));
test('Answer to GST follow-up', () => eq(interpretCommand('atharah', draft, { field: 'gst' }).patch.gstRate, 18));
test('Answer to customer follow-up', () => {
  eq(interpretCommand('Sharma Traders', { ...draft, customer: '' }, { field: 'customer' }).patch.customer, 'Sharma Traders');
});
test('"aur 20 elbow 25 rupaye" → append', () => {
  const r = interpretCommand('aur 20 elbow 25 rupaye', draft);
  eq(r.action, 'append');
  eq(item(r), { name: 'Elbow', qty: 20, rate: 25 });
});
test('"state Gujarat"', () => eq(interpretCommand('state Gujarat kar do', draft).patch.customerState, 'Gujarat'));
test('Whole new order while editing → replace', () => {
  eq(interpretCommand('Gupta Hardware ko 10 pipe 300 rupaye 18% GST', draft).action, 'replace');
});

// --- stats questions --------------------------------------------------------------
test('Stats question detection', () => {
  eq(isStatsQuestion('Is hafte kitne pipe bike?'), true, 'roman');
  eq(isStatsQuestion('इस हफ्ते कितने पाइप बिके'), true, 'devanagari');
  eq(isStatsQuestion('aaj ki total sale kitni hui'), true, 'today');
  eq(isStatsQuestion('Sharma Traders ko 50 pipe 360 rupaye'), false, 'order');
});

// --- GST maths ----------------------------------------------------------------------
test('CGST + SGST for same state', () => {
  const t = computeTotals({ items: [{ qty: 50, rate: 360 }], gstRate: 18, customerState: 'Maharashtra' }, 'Maharashtra');
  eq([t.subtotal, t.cgst, t.sgst, t.igst, t.total], [18000, 1620, 1620, 0, 21240]);
});
test('IGST for different state', () => {
  const t = computeTotals({ items: [{ qty: 50, rate: 360 }], gstRate: 18, customerState: 'Gujarat' }, 'Maharashtra');
  eq([t.inter, t.igst, t.cgst, t.total], [true, 3240, 0, 21240]);
});
test('Indian number format + words', () => {
  eq(inr(68400), '68,400');
  eq(inr(1234567), '12,34,567');
  eq(inr(1417.5), '1,417.50');
  eq(amountInWords(21240), 'Rupees Twenty One Thousand Two Hundred Forty Only');
  eq(amountInWords(1250000.5), 'Rupees Twelve Lakh Fifty Thousand and Fifty Paise Only');
});
test('UPI link', () => {
  eq(upiLink({ upiId: 'sharma@okaxis', payeeName: 'Mera Store', amount: 21240, note: 'Bill 1' }),
    'upi://pay?pa=sharma%40okaxis&pn=Mera%20Store&am=21240.00&cu=INR&tn=Bill%201');
});

// --- weekly stats (numbers from the brief) -------------------------------------------
const now = new Date();
const settings = { homeState: 'Maharashtra', upiId: 'mera.store@okaxis', shopName: 'Mera Store' };
const demo = {
  id: 'x', no: 'BB/26-27/0039', date: now.toISOString(), customer: 'Sharma Traders', customerState: 'Maharashtra',
  gstRate: 18, items: [{ name: 'Pipe', qty: 50, rate: 360, unit: 'pcs', hsn: '3917' }], homeState: 'Maharashtra',
};
test('Mock week before the demo bill', () => {
  const s = summarize(mockInvoices(now), settings, 'week', now);
  eq([s.bills, s.items, s.revenue], [8, 270, 47160]);
});
const week = () => [demo, ...mockInvoices(now)];
test('"Is hafte kitne pipe bike?" after the demo bill (brief wording)', () => {
  const d = statsAnswerData('Is hafte kitne pipe bike?', week(), settings, now);
  eq(hinglishAnswer(d), 'Is hafte total 140 pipe aur 320 items bike hain, total sale 68,400 rupaye.');
});
test('Stats answer worded in English and Hindi', () => {
  const d = statsAnswerData('How many pipes sold this week?', week(), settings, now, 'en');
  eq(wordAnswer(d, (k, ...a) => tIn('en', k, ...a)), 'This week, 140 pipe and 320 items in total were sold. Total sales: 68,400 rupees.');
  const h = statsAnswerData('इस हफ़्ते कितने पाइप बिके?', week(), settings, now, 'hi');
  eq(wordAnswer(h, (k, ...a) => tIn('hi', k, ...a)), 'इस हफ़्ते कुल 140 pipe और 320 आइटम बिके हैं, कुल बिक्री 68,400 रुपये।');
});

// --- memory of earlier bills ---------------------------------------------------------------
test('Remembers the latest price per item and returning customers', () => {
  const m = memory(week().sort((a, b) => new Date(b.date) - new Date(a.date)));
  eq(m.rates.get('pipe').rate, 360, 'latest pipe price (demo bill today)');
  eq(m.rates.get('ball valve').rate, 150);
  eq(m.customers.get('patel brothers').state, 'Gujarat', 'saved state → IGST next time');
  eq(m.customers.get('sharma traders').name, 'Sharma Traders');
  const older = memory(mockInvoices(now).sort((a, b) => new Date(b.date) - new Date(a.date)));
  eq(older.rates.get('pipe').rate, 350, 'without the demo bill, Singh Builders 2 days ago');
});

// --- bill history ------------------------------------------------------------------------
// Fixed clock: 30 Nov 2026, 8 pm (the demo bill is made "now").
const hNow = new Date(2026, 10, 30, 20, 0);
const hBills = (at = hNow) => [{ ...demo, date: at.toISOString() }, ...mockInvoices(at)]
  .sort((a, b) => new Date(b.date) - new Date(a.date));
const names = (list) => list.map((b) => b.customer);
test('History search: customer, item, bill no. and amount', () => {
  const all = hBills();
  eq(names(filterBills(all, { q: 'patel' }, settings, hNow)), ['Patel Brothers'], 'customer');
  eq(names(filterBills(all, { q: 'PIPE' }, settings, hNow)), ['Sharma Traders', 'Singh Builders', 'Patel Brothers', 'Gupta Hardware'], 'item');
  eq(names(filterBills(all, { q: '0039' }, settings, hNow)), ['Sharma Traders'], 'bill no');
  eq(names(filterBills(all, { q: '₹21,240' }, settings, hNow)), ['Sharma Traders'], 'amount with ₹ and comma');
  eq(names(filterBills(all, { q: 'singh pipe' }, settings, hNow)), ['Singh Builders'], 'all words must match');
  eq(filterBills(all, { q: 'cement' }, settings, hNow).length, 0, 'no match');
});
test('History period + sample filters', () => {
  eq(filterBills(hBills(), { period: 'today' }, settings, hNow).length, 2, 'today');
  eq(filterBills(hBills(), { period: 'week' }, settings, hNow).length, 9, 'last 7 days');
  eq(names(filterBills(hBills(), { samples: false }, settings, hNow)), ['Sharma Traders'], 'own bills only');
  const dec3 = new Date(2026, 11, 3, 20, 0);
  eq(periodStart('month', dec3).getDate(), 1, 'month starts on the 1st');
  eq(filterBills(hBills(dec3), { period: 'month' }, settings, dec3).length, 4, 'December bills only');
  eq(periodStart('all', hNow), null);
});
test('History day groups and totals', () => {
  const g = groupByDay(hBills(), settings);
  eq(g.length, 7, 'days');
  eq([g[0].bills.length, g[0].total, g[0].tax], [2, 22420, 3420], 'today: demo + Mehta & Sons');
  eq(g[2].bills.length, 1);
  eq(sumBills(hBills(), settings), { count: 9, total: 68400, tax: 10240 }, 'matches the weekly stats');
});
test('History CSV export', () => {
  const odd = { ...demo, id: 'y', no: 'BB/26-27/0040', customer: 'Rao, "Big" Stores', customerState: 'Gujarat' };
  const csv = billsCsv([{ ...demo, date: hNow.toISOString() }, odd], settings);
  const rows = csv.slice(1).trimEnd().split('\r\n');
  eq(csv[0], '﻿', 'BOM for Excel');
  eq(rows[0], 'Bill No,Date,Customer,Customer State,Place of Supply Type,Items,Taxable Value,CGST,SGST,IGST,GST %,Total,Payment,Sample');
  eq(rows[1], 'BB/26-27/0039,2026-11-30,Sharma Traders,Maharashtra,Intra-state,Pipe x 50 pcs @ 360,18000,1620,1620,0,18,21240,Paid,no');
  eq(rows[2].includes(',"Rao, ""Big"" Stores",Gujarat,'), true, 'comma + quotes escaped');
  eq(rows[2].includes('Inter-state'), true, 'IGST bill');
});

// --- udhaar (credit) -------------------------------------------------------------------------
test('Udhaar: what a dues sentence means', () => {
  const said = ['Sharma ka paisa baaki', 'kiska paisa baaki hai?', 'who owes me money', 'paisa aa gaya',
    'शर्मा का पैसा आ गया', 'उधार रखो', 'mark paid', 'Sharma Traders ko 50 pipe 360 each'];
  eq(said.map((s) => duesIntent(s, 'hi')), ['unpaid', 'ask', 'ask', 'paid', 'paid', 'unpaid', 'paid', null]);
  eq(['கடன்', 'ಬಾಕಿ', 'ਉਧਾਰ'].map((s, i) => duesIntent(s, ['ta', 'kn', 'pa'][i])), ['unpaid', 'unpaid', 'unpaid'], 'regional words');
});
test('Udhaar said inside an order is not an item', () => {
  const said = 'Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST, udhaar';
  const o = parseOrder(said, 'hi');
  eq([o.customer, o.items.map((i) => i.name), o.gstRate], ['Sharma Traders', ['Pipe'], 18]);
  eq(duesIntent(said, 'hi'), 'unpaid');
});
test('Udhaar: who owes what, and marking by customer name', () => {
  const bills = hBills(); // sample bills 33 (Patel) and 35 (Yadav) start unpaid
  const s = duesSummary(bills, settings);
  eq([s.count, s.total, s.customers.map((c) => [c.name, c.total])], [2, 17832, [['Patel Brothers', 16992], ['Yadav General Store', 840]]]);
  const paid = billsForName(bills, 'Patel ka paisa aa gaya', 'hi', 'paid');
  eq([paid.name, paid.bills.map((b) => b.id)], ['Patel Brothers', ['mock-33']]);
  const due = billsForName(bills, 'Mehta ka paisa baaki', 'hi', 'unpaid');
  eq([due.name, due.bills.map((b) => b.id)], ['Mehta & Sons', ['mock-38']]);
  eq(billsForName(bills, 'paisa baaki', 'hi', 'unpaid'), null, 'no name said');
  eq(filterBills(bills, { unpaid: true }, settings, hNow).map((b) => b.id), ['mock-35', 'mock-33'], 'unpaid filter');
});
test('Udhaar reminder has the amount, bill no. and a UPI link', () => {
  const cust = duesSummary(hBills(), settings).customers[0];
  const msg = reminderText(cust, settings, (k, ...a) => tIn('en', k, ...a));
  eq(['₹16,992', 'BB/26-27/0033', 'upi://pay?pa=mera.store%40okaxis', 'am=16992.00'].filter((x) => !msg.includes(x)), [], msg);
});

// --- to pay (the shop owes suppliers) -------------------------------------------------------
test('To pay: "I owe" is told apart from "they owe me"', () => {
  eq(payIntent('Gupta ko 5000 dene hain', 'hi'), { action: 'add', amount: 5000, name: 'Gupta' });
  eq(payIntent('गुप्ता को पाँच हज़ार देने हैं', 'hi'), { action: 'add', amount: 5000, name: 'Gupta' });
  eq(payIntent('I owe Ashirvad Pipes 12500', 'en'), { action: 'add', amount: 12500, name: 'Ashirvad Pipes' });
  eq(payIntent('Gupta ka udhaar chukana hai', 'hi'), { action: 'add', amount: null, name: 'Gupta' }, 'udhaar + chukana = I owe');
  eq(['kisko kitna dena hai', 'who do I owe'].map((s) => payIntent(s, 'hi').action), ['ask', 'ask']);
  eq(payIntent('Gupta ko de diya', 'hi'), { action: 'paid' });
  eq(['Sharma ka paisa baaki', 'who owes me money', 'Patel ka paisa aa gaya'].map((s) => payIntent(s, 'hi')), [null, null, null], 'collect side untouched');
});
test('To pay in regional languages', () => {
  const said = [['ಗುಪ್ತಾಗೆ 5000 ಕೊಡಬೇಕು', 'kn'], ['గుప్తాకు 5000 ఇవ్వాలి', 'te'], ['গুপ্তাকে 5000 দিতে হবে', 'bn'], ['குப்தாவுக்கு 5000 கொடுக்கணும்', 'ta']];
  eq(said.map(([s, l]) => payIntent(s, l)), [
    { action: 'add', amount: 5000, name: 'Gupta' }, { action: 'add', amount: 5000, name: 'Gupta' },
    { action: 'add', amount: 5000, name: 'Gupta' }, { action: 'add', amount: 5000, name: 'Kupta' }, // Tamil script has no "g"
  ]);
});
test('To pay: an order with "dena" is still an order', () => {
  const o = parseOrder('Sharma Traders ko 50 pipe dena hai 360 each', 'hi');
  eq([o.customer, o.items.map((i) => [i.name, i.qty, i.rate])], ['Sharma Traders', [['Pipe', 50, 360]]]);
  eq(parseOrder('Gupta ko 5000 dene hain', 'hi').items.filter((i) => i.name), [], 'no fake item called "Dene"');
});
test('To pay: totals by supplier and paying by name', () => {
  const list = [
    { id: 'a', name: 'Gupta', amount: 5000, date: '2026-11-29T10:00:00Z', paid: false },
    { id: 'b', name: 'Ashirvad Pipes Depot', amount: 12500, date: '2026-11-28T10:00:00Z', paid: false },
    { id: 'c', name: 'Gupta', amount: 1500, date: '2026-11-27T10:00:00Z', paid: false },
    { id: 'd', name: 'Gupta', amount: 900, date: '2026-11-20T10:00:00Z', paid: true },
  ];
  const s = payablesSummary(list);
  eq([s.total, s.count, s.suppliers.map((x) => [x.name, x.total])], [19000, 3, [['Ashirvad Pipes Depot', 12500], ['Gupta', 6500]]]);
  const hit = payablesForName(list, 'Gupta ko de diya', 'hi');
  eq([hit.name, hit.items.map((x) => x.id)], ['Gupta', ['a', 'c']]);
  eq(payablesForName(list, 'Ashirvad ka paisa chuka diya', 'hi').name, 'Ashirvad Pipes Depot');
  eq(payablesForName(list, 'Patel ka paisa aa gaya', 'hi'), null, 'a customer, not a supplier');
});

// --- female voice per language ------------------------------------------------------------
const V = (name, lang, localService = true) => ({ name, lang, localService, voiceURI: name });
test('Hindi: female natural voice beats male / robotic voices', () => {
  const list = [V('Microsoft Hemant - Hindi (India)', 'hi-IN'), V('Microsoft Madhur Online (Natural) - Hindi (India)', 'hi-IN', false),
    V('Microsoft Kalpana - Hindi (India)', 'hi-IN'), V('Microsoft Swara Online (Natural) - Hindi (India)', 'hi-IN', false)];
  eq(pickVoice(list, 'hi').name, 'Microsoft Swara Online (Natural) - Hindi (India)');
  eq(pickVoice([V('Microsoft Hemant - Hindi (India)', 'hi-IN'), V('Google हिन्दी', 'hi-IN', false)], 'hi').name, 'Google हिन्दी');
});
test('Each language gets its own female voice; none → null', () => {
  const list = [V('Microsoft Valluvar Online (Natural) - Tamil (India)', 'ta-IN', false), V('Microsoft Pallavi Online (Natural) - Tamil (India)', 'ta-IN', false),
    V('Microsoft Prabhat Online (Natural) - English (India)', 'en-IN', false), V('Microsoft Neerja Online (Natural) - English (India)', 'en-IN', false),
    V('Google UK English Male', 'en-GB', false)];
  eq(pickVoice(list, 'ta').name, 'Microsoft Pallavi Online (Natural) - Tamil (India)');
  eq(pickVoice(list, 'en').name, 'Microsoft Neerja Online (Natural) - English (India)');
  eq(pickVoice(list, 'kn'), null);
});

// --- 11 languages -----------------------------------------------------------------------------
function flatKeys(obj, prefix = '') {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? flatKeys(v, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
test('Every language has every UI string', () => {
  const master = flatKeys(LOCALES.en);
  const missing = LANG_CODES.flatMap((code) => master.filter((k) => k.split('.').reduce((o, p) => o?.[p], LOCALES[code]) == null).map((k) => `${code}:${k}`));
  // brand / acronym strings ("UPI ID", "GPay · PhonePe…") are the same in every language
  eq(missing.filter((k) => !/examples\.order\.[23]|examples\.(edit|stats)\.[4-6]|:upiApps|:upiId/.test(k)), []);
});
for (const code of LANG_CODES) {
  const ex = LOCALES[code].examples;
  test(`${code}: example order → Sharma Traders, 50 Pipe × 360, 18% GST`, () => {
    if (code === 'en') return;
    const o = parseOrder(ex.order[0], code);
    eq([o.customer, item(o), o.gstRate], ['Sharma Traders', { name: 'Pipe', qty: 50, rate: 360 }, 18]);
  });
  test(`${code}: edits, confirm, start over, stats question`, () => {
    eq(interpretCommand(ex.edit[0], draft, null, code).patch.items, [{ index: 0, qty: 60 }], ex.edit[0]);
    eq(interpretCommand(ex.edit[1], draft, null, code).patch.gstRate, 12, ex.edit[1]);
    const yes = ex.edit.find((e) => interpretCommand(e, draft, null, code).action === 'confirm');
    const again = ex.edit.find((e) => interpretCommand(e, draft, null, code).action === 'rerecord');
    eq([!!yes, !!again], [true, true], 'confirm / start-over phrases');
    eq(isStatsQuestion(ex.stats[0], code), true, ex.stats[0]);
    const d = statsAnswerData(ex.stats[0], week(), settings, now, code);
    eq([d.kind, d.qty], ['item', '140'], ex.stats[0]);
  });
}
test('Regional orders without GST ask for it (amber follow-up)', () => {
  for (const code of ['bn', 'mr', 'gu', 'pa', 'ta', 'te', 'kn', 'ml', 'or']) {
    const o = parseOrder(LOCALES[code].examples.order[1], code);
    eq([o.customer, item(o), o.gstRate], ['Sharma Traders', { name: 'Sugar', qty: 10, rate: 48 }, null], code);
  }
});
test('English examples', () => {
  const ex = LOCALES.en.examples.order.map((s) => parseOrder(s, 'en'));
  eq([ex[0].customer, item(ex[0]), ex[0].gstRate], ['Sharma Traders', { name: 'Pipe', qty: 50, rate: 360 }, 18]);
  eq([ex[1].customer, item(ex[1], 1), ex[1].items[0].unit], ['Gupta Hardware', { name: 'Elbow', qty: 50, rate: 25 }, 'bag']);
  eq([ex[2].customer, ex[2].customerState], ['Patel Brothers', 'Gujarat']);
  eq([ex[3].customer, item(ex[3]), ex[3].gstRate], ['Verma Kirana', { name: 'Sugar', qty: 10, rate: 48 }, null]);
});

// --- transliteration, QR, PDF -----------------------------------------------------------
test('Transliteration with schwa deletion', () => {
  eq(['कमल', 'सरकार', 'शर्मा', 'मित्र', 'नमकीन'].map(translit), ['kamal', 'sarkar', 'sharma', 'mitra', 'namkeen']);
});
test('QR structure', () => {
  const qr = encodeQR(upiLink({ upiId: 'sharma@okaxis', payeeName: 'Mera Store', amount: 21240, note: 'Bill BB/26-27/0039' }));
  eq(qr.size, qr.version * 4 + 17, 'size');
  const m = qr.modules;
  // finder pattern corners + dark module
  eq([m[0][0], m[0][6], m[6][0], m[1][1], m[2][2]], [true, true, true, false, true], 'finder');
  eq(m[qr.size - 8][8], true, 'dark module');
});

async function pdfTest() {
  const blob = buildInvoicePdf(demo, settings);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const text = new TextDecoder('latin1').decode(bytes);
  if (!text.startsWith('%PDF-1.4')) throw new Error('missing header');
  const xref = Number(/startxref\n(\d+)/.exec(text)[1]);
  if (!text.slice(xref).startsWith('xref')) throw new Error('startxref wrong');
  const offsets = [...text.slice(xref).matchAll(/(\d{10}) 00000 n /g)].map((x) => Number(x[1]));
  offsets.forEach((o, i) => {
    if (!text.slice(o).startsWith(`${i + 1} 0 obj`)) throw new Error(`object ${i + 1} offset wrong`);
  });
  if (!text.includes('Sharma Traders') || !text.includes('21,240')) throw new Error('content missing');
}

export async function run() {
  try { await pdfTest(); results.push({ name: 'PDF structure + xref offsets', ok: true }); } catch (err) {
    results.push({ name: 'PDF structure + xref offsets', ok: false, err: err.message });
  }
  return results;
}
