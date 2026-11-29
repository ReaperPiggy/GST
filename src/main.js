// main.js — BolBill app: views, voice flow, follow-up questions, edits, PDF/UPI/WhatsApp.
//
// Flow: Tap to Speak → live transcript → parse → confirm card (tap or voice edits,
// amber follow-ups for missing fields) → Confirm → GST PDF + UPI QR + WhatsApp.

import { parseOrder, interpretCommand, isStatsQuestion, scoreOrder, hsnFor } from './parser.js';
import { computeTotals, inr, num, isValidUpi } from './gst.js';
import {
  loadSettings, saveSettings, allInvoices, createInvoice, resetDemo, invoiceTotals, buyerState, startOfDay,
} from './store.js';
import { summarize, dailySeries, answerQuestion } from './stats.js';
import { buildInvoicePdf, shareText, paymentLink, shopName } from './invoice.js';
import { qrSvg } from './qr.js';
import { Listener, canListen, speak, stopSpeaking, ERRORS } from './voice.js';
import { STATE_NAMES, STATE_CODE, UNIT_LABELS, GST_SLABS } from './lexicon.js';
import { icon } from './icons.js';

const app = document.getElementById('app');
const listener = new Listener();
let settings = loadSettings();

const state = {
  tab: 'bills', // bills | stats
  view: 'home', // home | confirm | edit | done
  range: 'week', // stats range: today | week
  draft: null, // bill being confirmed
  awaiting: null, // { field, index } the follow-up question we asked
  say: null, // last spoken line { roman, hindi }
  invoice: null, // saved invoice shown on the done screen
  fromList: false,
  listen: null, // { mode, final, interim, error }
  sheet: null, // { type: 'field' | 'settings' | 'type', … }
  statsQA: [],
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const rs = (n) => `₹${inr(n)}`;

// ---------------------------------------------------------------------------
// Example phrases (also used by the "type instead" sheet for quick demos)
const EXAMPLES = {
  order: [
    'Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST',
    'शर्मा ट्रेडर्स को पचास पाइप, साढ़े तीन सौ रुपये हर एक, अठारह प्रतिशत जीएसटी',
    'Gupta Hardware ke liye 20 bori cement 380 rupaye aur 50 elbow 25 rupaye, 18% GST',
    'Patel Brothers Gujarat wale ko 40 pipe 360 rupaye, GST 18',
    'Verma Kirana ko 10 kilo cheeni 48 rupaye kilo',
  ],
  edit: [
    'Quantity 60 kar do', 'GST 12 percent', 'Customer ka naam Verma Stores kar do', 'State Gujarat',
    'Aur 20 elbow 25 rupaye', 'Haan confirm', 'Wapas suno',
  ],
  stats: ['Is hafte kitne pipe bike?', 'Aaj ki sale kitni hui?', 'Sabse zyada kya bika?', 'Is hafte kitne bill bane?'],
};

// ---------------------------------------------------------------------------
// Draft helpers
const blankItem = () => ({ name: '', qty: null, rate: null, unit: 'pcs', hsn: '' });
const toDraftItem = (it) => ({ name: it.name || '', qty: it.qty, rate: it.rate, unit: it.unit || 'pcs', hsn: it.hsn || hsnFor(it.name) });

function draftFrom(o) {
  return {
    customer: o.customer || '',
    mobile: '',
    customerState: o.customerState || (o.inter ? '' : settings.homeState || ''),
    needState: !!o.inter && !o.customerState,
    gstRate: o.gstRate,
    items: o.items.map(toDraftItem),
    transcript: o.transcript,
    lastHeard: o.transcript,
  };
}

const draftTotals = (d) => computeTotals({ ...d, customerState: d.customerState || settings.homeState }, settings.homeState);

function missingFields(d) {
  const m = [];
  if (!String(d.customer || '').trim()) m.push({ field: 'customer' });
  if (!d.items.length) m.push({ field: 'items' });
  d.items.forEach((it, index) => {
    if (!String(it.name || '').trim()) m.push({ field: 'item', index });
    if (!(Number(it.qty) > 0)) m.push({ field: 'qty', index });
    if (!(Number(it.rate) > 0)) m.push({ field: 'rate', index });
  });
  if (d.gstRate == null || d.gstRate === '' || Number.isNaN(Number(d.gstRate))) m.push({ field: 'gst' });
  if (d.needState && (!d.customerState || d.customerState === settings.homeState)) m.push({ field: 'state' });
  return m;
}

function followUp(m) {
  const it = m.index != null ? state.draft.items[m.index] : null;
  const name = it?.name || 'Item';
  switch (m.field) {
    case 'customer': return { roman: 'Customer ka naam kya hai?', hindi: 'कस्टमर का नाम क्या है?' };
    case 'items': return { roman: 'Kya saman hai? Item, quantity aur rate boliye.', hindi: 'क्या सामान है? आइटम, क्वांटिटी और रेट बोलिए।' };
    case 'item': return { roman: 'Kaunsa item hai?', hindi: 'कौन सा आइटम है?' };
    case 'qty': return { roman: `${name} kitne chahiye?`, hindi: `${name} कितने चाहिए?` };
    case 'rate': return { roman: `${name} ka rate kitna hai?`, hindi: `${name} का रेट कितना है?` };
    case 'gst': return { roman: 'Kitna percent GST lagana hai?', hindi: 'कितना परसेंट जीएसटी लगाना है?' };
    case 'state': return { roman: 'Customer kis state se hai?', hindi: 'कस्टमर किस स्टेट से है?' };
    default: return null;
  }
}

function readback(d) {
  const t = draftTotals(d);
  const ro = d.items.map((it) => `${num(it.qty)} ${it.name.toLowerCase()}, ${inr(it.rate)} rupaye each`).join(', aur ');
  const hi = d.items.map((it) => `${num(it.qty)} ${it.name}, ${inr(it.rate)} रुपये each`).join(', और ');
  const tax = t.inter ? 'IGST' : 'GST';
  return {
    roman: `${d.customer} ke liye ${ro}, ${num(d.gstRate)}% ${tax}, total ${inr(t.total)} rupaye. Confirm karein?`,
    hindi: `${d.customer} के लिए ${hi}, ${num(d.gstRate)} परसेंट ${t.inter ? 'IGST' : 'जीएसटी'}, टोटल ${inr(t.total)} रुपये। कन्फर्म करें?`,
  };
}

function talk(line) {
  if (!line) return;
  state.say = line;
  if (settings.speak) speak(line.roman, line.hindi);
}

/** Re-check the draft after any change; speak a read-back or the next follow-up question. */
function refreshDraft({ speakMode = null, changes = null } = {}) {
  const miss = missingFields(state.draft);
  state.awaiting = miss[0] || null;
  if (speakMode === 'readback') {
    talk(miss.length ? followUp(miss[0]) : readback(state.draft));
  } else if (speakMode === 'patch') {
    if (miss.length) {
      const f = followUp(miss[0]);
      talk({ roman: `Theek hai. ${f.roman}`, hindi: `ठीक है। ${f.hindi}` });
    } else {
      const t = draftTotals(state.draft);
      const c = changes?.roman ? `, ${changes.roman}` : '';
      const ch = changes?.hindi ? `, ${changes.hindi}` : '';
      talk({
        roman: `Theek hai${c}. Naya total ${inr(t.total)} rupaye. Confirm karein?`,
        hindi: `ठीक है${ch}। नया टोटल ${inr(t.total)} रुपये। कन्फर्म करें?`,
      });
    }
  }
  render();
}

function applyPatch(p) {
  const d = state.draft;
  const ro = [];
  const hi = [];
  if (p.customer != null) { d.customer = p.customer; ro.push(`customer ${p.customer}`); hi.push(`कस्टमर ${p.customer}`); }
  if (p.customerState) {
    d.customerState = p.customerState;
    d.needState = false;
    const inter = settings.homeState && p.customerState !== settings.homeState;
    ro.push(`state ${p.customerState}${inter ? ', IGST lagega' : ''}`);
    hi.push(`स्टेट ${p.customerState}${inter ? ', IGST लगेगा' : ''}`);
  }
  if (p.needState) d.needState = true;
  if (p.gstRate != null) { d.gstRate = p.gstRate; ro.push(`GST ${num(p.gstRate)}%`); hi.push(`जीएसटी ${num(p.gstRate)} परसेंट`); }
  for (const ip of p.items || []) {
    while (d.items.length <= ip.index) d.items.push(blankItem());
    const it = d.items[ip.index];
    if (ip.name != null) { it.name = ip.name; it.hsn = hsnFor(ip.name) || it.hsn; ro.push(`item ${ip.name}`); hi.push(`आइटम ${ip.name}`); }
    if (ip.qty != null) { it.qty = ip.qty; ro.push(`quantity ${num(ip.qty)}`); hi.push(`क्वांटिटी ${num(ip.qty)}`); }
    if (ip.rate != null) { it.rate = ip.rate; ro.push(`rate ${inr(ip.rate)}`); hi.push(`रेट ${inr(ip.rate)}`); }
  }
  return { roman: ro.join(', '), hindi: hi.join(', ') };
}

function discardDraft() {
  state.draft = null;
  state.awaiting = null;
  state.say = null;
  state.view = 'home';
}

// ---------------------------------------------------------------------------
// Utterance routing
function looksLikeOrder(text) {
  const o = parseOrder(text);
  return !!o.customer && o.items.some((it) => it.qty != null);
}

function handleUtterance(raw, mode, alts = [raw]) {
  const text = String(raw || '').trim();
  if (!text) return;
  if ((state.view === 'confirm' || state.view === 'edit') && state.draft) { handleCommand(text); return; }
  if (interpretCommand(text, { items: [] }).action === 'rerecord') { startListening('order'); return; }
  if (isStatsQuestion(text) || (mode === 'stats' && !looksLikeOrder(text))) { answerStats(text); return; }
  newOrder(text, alts);
}

function newOrder(text, alts) {
  const parsed = [...new Set([text, ...(alts || [])])].filter(Boolean).map(parseOrder);
  const best = parsed.reduce((a, b) => (scoreOrder(b) > scoreOrder(a) ? b : a));
  if (!best.customer && !best.items.length && best.gstRate == null) {
    talk({ roman: 'Samajh nahi aaya. Customer, item, quantity, rate aur GST boliye.', hindi: 'समझ नहीं आया। कस्टमर, आइटम, क्वांटिटी, रेट और जीएसटी बोलिए।' });
    toast(`Samajh nahi aaya: “${text}”`);
    render();
    return;
  }
  best.transcript = text;
  state.draft = draftFrom(best);
  state.view = 'confirm';
  refreshDraft({ speakMode: 'readback' });
}

function handleCommand(text) {
  const r = interpretCommand(text, state.draft, state.awaiting);
  state.draft.lastHeard = text;
  switch (r.action) {
    case 'rerecord':
      discardDraft();
      startListening('order');
      return;
    case 'confirm':
      confirmDraft();
      return;
    case 'cancel':
      discardDraft();
      talk({ roman: 'Theek hai, bill cancel kar diya.', hindi: 'ठीक है, बिल कैंसल कर दिया।' });
      render();
      return;
    case 'replace':
      state.draft = draftFrom(r.order);
      refreshDraft({ speakMode: 'readback' });
      return;
    case 'append':
      r.items.forEach((it) => state.draft.items.push(toDraftItem(it)));
      if (r.gstRate != null) state.draft.gstRate = r.gstRate;
      refreshDraft({
        speakMode: 'patch',
        changes: {
          roman: `${r.items.map((i) => `${num(i.qty)} ${i.name.toLowerCase()}`).join(', ')} jod diya`,
          hindi: `${r.items.map((i) => `${num(i.qty)} ${i.name}`).join(', ')} जोड़ दिया`,
        },
      });
      return;
    case 'patch':
      refreshDraft({ speakMode: 'patch', changes: applyPatch(r.patch) });
      return;
    default:
      talk({ roman: 'Samajh nahi aaya. Jaise boliye: "Quantity 60 kar do".', hindi: 'समझ नहीं आया। जैसे बोलिए: क्वांटिटी 60 कर दो।' });
      render();
  }
}

function confirmDraft() {
  const miss = missingFields(state.draft);
  state.view = 'confirm';
  if (miss.length) {
    state.awaiting = miss[0];
    talk(followUp(miss[0]));
    toast('Amber fields bharna zaroori hai');
    render();
    return;
  }
  const inv = createInvoice(state.draft, settings);
  state.invoice = inv;
  state.fromList = false;
  state.draft = null;
  state.awaiting = null;
  state.view = 'done';
  const t = invoiceTotals(inv, settings);
  talk({
    roman: `Bill ban gaya. Total ${inr(t.total)} rupaye. WhatsApp pe bhejne ke liye button dabaiye.`,
    hindi: `बिल बन गया। टोटल ${inr(t.total)} रुपये। व्हाट्सऐप पे भेजने के लिए बटन दबाइए।`,
  });
  render();
}

function answerStats(text) {
  const a = answerQuestion(text, allInvoices(), settings);
  state.statsQA = [{ q: text, a: a.roman }, ...state.statsQA].slice(0, 3);
  state.tab = 'stats';
  state.view = 'home';
  talk(a);
  render();
}

// ---------------------------------------------------------------------------
// Listening
const listenMode = () => ((state.view === 'confirm' || state.view === 'edit') ? 'edit' : state.tab === 'stats' && state.view === 'home' ? 'stats' : 'order');

function startListening(mode = listenMode()) {
  stopSpeaking();
  if (!canListen || !window.isSecureContext) {
    openType(mode);
    toast(!canListen
      ? 'Is browser mein voice nahi hai (Chrome / Edge use karein). Abhi type karke try karein.'
      : 'Mic ke liye HTTPS ya localhost chahiye. Abhi type karke try karein.');
    return;
  }
  state.listen = { mode, final: '', interim: '', error: '' };
  state.sheet = null;
  render();
  listener.start({
    lang: settings.lang,
    onUpdate: (final, interim) => {
      if (!state.listen) return;
      state.listen.final = final;
      state.listen.interim = interim;
      paintLive();
    },
    onDone: (text, alts) => {
      const m = state.listen?.mode || mode;
      if (!text) { showListenError('no-speech'); return; }
      state.listen = null;
      render();
      handleUtterance(text, m, alts);
    },
    onError: showListenError,
  });
}

function showListenError(err) {
  state.listen = { ...(state.listen || { mode: listenMode(), final: '', interim: '' }), error: ERRORS[err] || `Voice error: ${err}` };
  render();
}

function paintLive() {
  const f = document.getElementById('live-final');
  const i = document.getElementById('live-interim');
  const ph = document.getElementById('live-ph');
  if (f) f.textContent = state.listen.final;
  if (i) i.textContent = (state.listen.final && state.listen.interim ? ' ' : '') + state.listen.interim;
  if (ph) ph.hidden = !!(state.listen.final || state.listen.interim);
}

// ---------------------------------------------------------------------------
// PDF / share
const pdfName = (inv) => `${inv.no.replace(/[^\w-]+/g, '-')}.pdf`;

function downloadPdf(inv) {
  const url = URL.createObjectURL(buildInvoicePdf(inv, settings));
  const a = document.createElement('a');
  a.href = url;
  a.download = pdfName(inv);
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

async function shareWhatsApp(inv) {
  const text = shareText(inv, settings);
  const file = new File([buildInvoicePdf(inv, settings)], pdfName(inv), { type: 'application/pdf' });
  const touch = window.matchMedia('(pointer: coarse)').matches;
  if (touch && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], text, title: `Invoice ${inv.no}` });
      return;
    } catch (err) {
      if (err.name === 'AbortError') return;
    }
  }
  const phone = inv.mobile ? `91${inv.mobile}` : '';
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
  if (!touch) {
    downloadPdf(inv);
    toast('PDF download ho gaya — WhatsApp chat mein attach karein');
  }
}

// ---------------------------------------------------------------------------
// Small UI helpers
let toastTimer = null;
function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3200);
}

function when(iso) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const days = Math.round((startOfDay(new Date()) - startOfDay(d)) / 86400000);
  if (days === 0) return `Aaj ${time}`;
  if (days === 1) return `Kal ${time}`;
  if (days < 7) return `${days} din pehle`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

const stateOptions = (selected, placeholder) => `<option value="">${esc(placeholder)}</option>${
  STATE_NAMES.map((s) => `<option value="${esc(s)}" ${s === selected ? 'selected' : ''}>${esc(s)} (${STATE_CODE[s]})</option>`).join('')}`;

const unitOptions = (selected) => UNIT_LABELS.map((u) => `<option ${u === selected ? 'selected' : ''}>${u}</option>`).join('');

function totalsHtml(t, id = '') {
  const tax = t.inter
    ? `<div><span>IGST ${num(t.rate)}%</span><b>${rs(t.igst)}</b></div>`
    : `<div><span>CGST ${num(t.rate / 2)}%</span><b>${rs(t.cgst)}</b></div><div><span>SGST ${num(t.rate / 2)}%</span><b>${rs(t.sgst)}</b></div>`;
  return `<div class="totals" ${id ? `id="${id}"` : ''}><div><span>Subtotal</span><b>${rs(t.subtotal)}</b></div>${tax}
    <div class="grand"><span>Grand Total</span><b>${rs(t.total)}</b></div></div>`;
}

function gstChips(current) {
  const slabs = [...GST_SLABS];
  if (current != null && current !== '' && !slabs.includes(Number(current))) slabs.push(Number(current));
  return slabs.map((g) => {
    const on = current != null && current !== '' && Number(current) === g;
    return `<button class="chip ${on ? 'on' : ''}" data-act="gst" data-v="${g}" aria-pressed="${on}">${g}%</button>`;
  }).join('');
}

// ---------------------------------------------------------------------------
// Views
function topbar() {
  return `<header class="topbar">
    <div class="brand"><span class="logo">${icon('mic')}</span>
      <div class="brand-text"><b>${esc(shopName(settings))}</b><small>BolBill · bolo aur GST bill banao</small></div></div>
    <div class="top-actions">
      <button class="icon-btn" data-act="type" aria-label="Type karein">${icon('keyboard')}</button>
      <button class="icon-btn" data-act="settings" aria-label="Settings">${icon('settings')}</button>
    </div>
  </header>`;
}

function dock() {
  const editing = state.view === 'confirm' || state.view === 'edit';
  const label = state.listen ? 'Sun raha hoon…' : editing ? 'Bol ke badlein' : 'Tap to Speak';
  const on = (t) => (state.view === 'home' && state.tab === t ? 'on' : '');
  return `<nav class="dock" aria-label="Main">
    <button class="tab ${on('bills')}" data-act="tab" data-v="bills">${icon('receipt')}<span>Bills</span></button>
    <div class="mic-wrap">
      <button class="mic ${state.listen ? 'live' : ''} ${state.awaiting && !state.listen ? 'attention' : ''}" data-act="mic" aria-label="${label}">${icon('mic')}</button>
      <span class="mic-label">${label}</span>
    </div>
    <button class="tab ${on('stats')}" data-act="tab" data-v="stats">${icon('chart')}<span>Store Stats</span></button>
  </nav>`;
}

function viewHome() {
  const invoices = allInvoices();
  const today = summarize(invoices, settings, 'today');
  const week = summarize(invoices, settings, 'week');
  const needsSetup = !isValidUpi(settings.upiId) || !settings.homeState;
  const rows = invoices.slice(0, 12).map((inv) => {
    const t = invoiceTotals(inv, settings);
    const what = inv.items.map((it) => `${num(it.qty)} ${it.name}`).join(', ');
    return `<li><button class="bill-row" data-act="open-inv" data-id="${esc(inv.id)}">
      <span class="avatar" aria-hidden="true">${esc(inv.customer.trim()[0] || '?')}</span>
      <span class="bill-main"><b>${esc(inv.customer)}</b><small>${esc(what)}</small><small class="when">${when(inv.date)}</small></span>
      <span class="bill-amt"><b>${rs(t.total)}</b><small class="tag ${t.inter ? 'igst' : ''}">${t.inter ? 'IGST' : 'CGST+SGST'}</small></span>
    </button></li>`;
  }).join('');
  return `<section class="screen">
    ${needsSetup ? `<button class="banner" data-act="settings">${icon('alert')}<span><b>Ek baar setup karein</b><small>UPI ID aur apni state daalein — QR aur sahi GST ke liye</small></span><em>Setup</em></button>` : ''}
    ${state.draft ? `<button class="banner draft" data-act="resume">${icon('pencil')}<span><b>Adhoora bill${state.draft.customer ? `: ${esc(state.draft.customer)}` : ''}</b><small>Tap karke poora karein</small></span><em>Continue</em></button>` : ''}
    <div class="card hero">
      <div><span class="eyebrow">Aaj ki sale</span><div class="big">${rs(today.revenue)}</div><span class="sub">${today.bills} bill · ${num(today.items)} items</span></div>
      <div class="hero-side"><span class="eyebrow">Is hafte</span><div class="mid">${rs(week.revenue)}</div><span class="sub">${week.bills} bill</span></div>
    </div>
    <div class="card hint">
      <span class="eyebrow">${icon('mic')} Neeche mic dabaiye aur poora order boliye</span>
      <p class="quote">“Sharma Traders ko 50 pipe, 360 rupaye each, 18% GST”</p>
      <button class="link" data-act="type">${icon('keyboard')} Ya type karke try karein</button>
    </div>
    <h2 class="section-title">Recent Bills <span>${invoices.length}</span></h2>
    <ul class="bill-list">${rows}</ul>
  </section>`;
}

function chart(series) {
  const max = Math.max(...series.map((s) => s.revenue), 1);
  const peak = series.reduce((a, b) => (b.revenue > a.revenue ? b : a));
  return `<div class="chart" role="group" aria-label="Pichhle 7 din ki sale">
    ${series.map((s) => `<div class="bar-col">
      <button class="bar-hit" aria-label="${s.label}: ${rs(s.revenue)}, ${s.bills} bill">
        <span class="tip">${rs(s.revenue)}<small>${s.bills} bill</small></span>
        ${s === peak && s.revenue ? `<span class="bar-val">${rs(s.revenue)}</span>` : ''}
        <span class="bar ${s.today ? 'today' : ''}" style="height:${s.revenue ? Math.max(3, (s.revenue / max) * 100) : 0}%"></span>
      </button>
      <span class="bar-label ${s.today ? 'today' : ''}">${s.label}</span>
    </div>`).join('')}
  </div>
  <details class="table-view"><summary>Table mein dekhein</summary>
    <table><thead><tr><th>Din</th><th>Bills</th><th>Sale</th></tr></thead><tbody>
    ${series.map((s) => `<tr><td>${s.date.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' })}</td><td>${s.bills}</td><td>${rs(s.revenue)}</td></tr>`).join('')}
    </tbody></table></details>`;
}

function viewStats() {
  const invoices = allInvoices();
  const s = summarize(invoices, settings, state.range);
  const series = dailySeries(invoices, settings);
  const topMax = Math.max(...s.top.map((e) => e.qty), 1);
  const label = state.range === 'today' ? 'Aaj' : 'Is hafte (7 din)';
  const top = s.top.slice(0, 5).map((e, i) => `<li>
      <span class="rank">${i + 1}</span>
      <span class="top-main"><b>${esc(e.name)}</b><span class="meter"><span style="width:${(e.qty / topMax) * 100}%"></span></span></span>
      <span class="top-num"><b>${num(e.qty)}</b><small>${esc(e.unit)} · ${rs(e.amount)}</small></span>
    </li>`).join('') || '<li class="empty">Abhi koi sale nahi</li>';
  const qa = state.statsQA.map((x) => `<div class="qa"><p class="q">“${esc(x.q)}”</p><p class="a">${icon('speaker')} ${esc(x.a)}</p></div>`).join('');
  return `<section class="screen">
    <div class="seg" role="tablist">
      <button role="tab" class="${state.range === 'today' ? 'on' : ''}" data-act="range" data-v="today" aria-selected="${state.range === 'today'}">Aaj</button>
      <button role="tab" class="${state.range === 'week' ? 'on' : ''}" data-act="range" data-v="week" aria-selected="${state.range === 'week'}">Is hafte</button>
    </div>
    <div class="card stat-hero">
      <span class="eyebrow">Total sale · ${label}</span>
      <div class="big">${rs(s.revenue)}</div>
      <div class="kpis">
        <div><b>${num(s.items)}</b><small>Items bike</small></div>
        <div><b>${s.bills}</b><small>Bills</small></div>
        <div><b>${rs(s.bills ? Math.round(s.revenue / s.bills) : 0)}</b><small>Avg bill</small></div>
      </div>
    </div>
    <div class="card ask">
      <h3>${icon('mic')} Mic se poochiye</h3>
      ${qa}
      <p class="muted">Neeche mic dabaiye aur boliye — ya sawaal tap karein:</p>
      <div class="chips wrap">${EXAMPLES.stats.map((q) => `<button class="chip" data-act="ask" data-text="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    </div>
    <div class="card"><h3>Top-selling items <small>${label}</small></h3><ul class="top-list">${top}</ul></div>
    <div class="card"><h3>Roz ki sale <small>pichhle 7 din</small></h3>${chart(series)}</div>
  </section>`;
}

function viewConfirm() {
  const d = state.draft;
  const t = draftTotals(d);
  const miss = missingFields(d);
  const M = (f, i) => (miss.some((m) => m.field === f && (i == null || m.index === i)) ? 'missing' : '');
  const A = (f, i) => (state.awaiting && state.awaiting.field === f && (i == null || state.awaiting.index === i) ? 'asking' : '');
  const custState = d.customerState || settings.homeState;
  const supply = !settings.homeState ? 'Shop ki state settings mein daalein' : t.inter ? 'Dusri state → IGST' : 'Same state → CGST + SGST';
  const items = d.items.map((it, i) => {
    const line = t.lines[i];
    return `<div class="item">
      <button class="field ${M('item', i)} ${A('item', i)}" data-act="field" data-field="name" data-i="${i}">
        <span class="label">Item${d.items.length > 1 ? ` ${i + 1}` : ''}</span>
        <span class="value">${it.name ? esc(it.name) : 'Item ka naam?'}</span>${icon('pencil', 'edit-ic')}
      </button>
      <div class="nums">
        <button class="num ${M('qty', i)} ${A('qty', i)}" data-act="field" data-field="qty" data-i="${i}">
          <span class="label">Qty</span><span class="value">${it.qty != null ? num(it.qty) : '?'}</span><small>${esc(it.unit || 'pcs')}</small></button>
        <span class="op" aria-hidden="true">×</span>
        <button class="num ${M('rate', i)} ${A('rate', i)}" data-act="field" data-field="rate" data-i="${i}">
          <span class="label">Rate</span><span class="value">${it.rate != null ? rs(it.rate) : '?'}</span><small>each</small></button>
        <div class="num result"><span class="label">= Amount</span><span class="value">${rs(line.amount)}</span></div>
      </div>
    </div>`;
  }).join('') || `<button class="field missing asking" data-act="edit"><span class="label">Items</span><span class="value">Item, quantity aur rate bolein</span>${icon('plus', 'edit-ic')}</button>`;

  return `<section class="screen confirm">
    <div class="confirm-head">
      <div><span class="eyebrow">Step 2 · Check karein</span><h2>Bill ka summary</h2></div>
      <button class="icon-btn" data-act="discard" aria-label="Bill hatao">${icon('x')}</button>
    </div>
    ${state.say ? `<div class="say ${miss.length ? 'ask' : ''}">${icon('speaker')}<span>${esc(state.say.roman)}</span><button class="link" data-act="replay">Phir suno</button></div>` : ''}
    <p class="heard">Aapne bola: “${esc(d.lastHeard || d.transcript || '')}”</p>
    <div class="card bill-card">
      <button class="field big ${M('customer')} ${A('customer')}" data-act="field" data-field="customer">
        <span class="label">Customer</span><span class="value">${d.customer ? esc(d.customer) : 'Naam bolein ya tap karein'}</span>${icon('pencil', 'edit-ic')}
      </button>
      <button class="field slim ${M('state')} ${A('state')}" data-act="field" data-field="state">
        <span class="label">State</span><span class="value">${esc(custState || 'Set nahi')} <small>${supply}</small></span>${icon('pencil', 'edit-ic')}
      </button>
      ${items}
      <div class="gst ${M('gst')} ${A('gst')}">
        <span class="label">GST rate${d.gstRate == null ? ' — kitna lagana hai?' : ''}</span>
        <div class="chips">${gstChips(d.gstRate)}</div>
      </div>
      ${totalsHtml(t)}
    </div>
    <button class="btn go xl" data-act="confirm">${icon('check')} Confirm · Bill banao</button>
    <div class="btn-row">
      <button class="btn ghost" data-act="edit">${icon('pencil')} Edit Manually</button>
      <button class="btn ghost" data-act="rerecord">${icon('redo')} Re-record</button>
    </div>
    <p class="voice-tip">${icon('mic')} Mic dabakar badlein: “Quantity 60 kar do”, “GST 12 percent”, “Haan confirm”, “Wapas suno”</p>
  </section>`;
}

function viewEdit() {
  const d = state.draft;
  const items = d.items.map((it, i) => `<div class="edit-item">
      <div class="edit-item-head"><b>Item ${i + 1}</b>
        <button class="icon-btn small" data-act="del-item" data-i="${i}" aria-label="Item ${i + 1} hatao">${icon('trash')}</button></div>
      <label class="fld"><span>Item ka naam</span><input data-bind="name" data-i="${i}" value="${esc(it.name)}" autocomplete="off"></label>
      <div class="grid3">
        <label class="fld"><span>Qty</span><input data-bind="qty" data-i="${i}" inputmode="decimal" value="${it.qty ?? ''}"></label>
        <label class="fld"><span>Unit</span><select data-bind="unit" data-i="${i}">${unitOptions(it.unit)}</select></label>
        <label class="fld"><span>Rate ₹</span><input data-bind="rate" data-i="${i}" inputmode="decimal" value="${it.rate ?? ''}"></label>
      </div>
      <label class="fld"><span>HSN code (optional)</span><input data-bind="hsn" data-i="${i}" inputmode="numeric" value="${esc(it.hsn)}"></label>
    </div>`).join('');
  return `<section class="screen edit">
    <div class="confirm-head">
      <div><span class="eyebrow">Edit Manually</span><h2>Bill badlein</h2></div>
      <button class="icon-btn" data-act="edit-done" aria-label="Wapas">${icon('x')}</button>
    </div>
    <div class="card form">
      <label class="fld"><span>Customer ka naam</span><input data-bind="customer" value="${esc(d.customer)}" autocomplete="off"></label>
      <label class="fld"><span>Customer mobile (WhatsApp ke liye, optional)</span><input data-bind="mobile" inputmode="tel" value="${esc(d.mobile)}" placeholder="98XXXXXXXX"></label>
      <label class="fld"><span>Customer ki state</span><select data-bind="customerState">${stateOptions(d.customerState || settings.homeState, 'Shop wali state')}</select></label>
      <div class="fld"><span>GST rate</span><div class="chips">${gstChips(d.gstRate)}</div></div>
    </div>
    ${items}
    <button class="btn ghost wide" data-act="add-item">${icon('plus')} Item jodein</button>
    <div class="card">${totalsHtml(draftTotals(d), 'edit-totals')}</div>
    <button class="btn go xl" data-act="edit-done">${icon('check')} Save karke wapas</button>
  </section>`;
}

function viewDone() {
  const inv = state.invoice;
  const t = invoiceTotals(inv, settings);
  const link = paymentLink(inv, settings);
  const head = state.fromList
    ? `<button class="back" data-act="home">${icon('back')} Bills</button>`
    : `<div class="done-badge">${icon('check')}</div><h2 class="done-title">Bill ban gaya!</h2>`;
  const qr = link
    ? `<div class="qr">${qrSvg(link, { label: `UPI QR for ${rs(t.total)}` })}</div>
       <div class="qr-info"><b>Scan karke pay karein</b><small>${esc(settings.upiId)}</small><span class="qr-amt">${rs(t.total)}</span><small>GPay · PhonePe · Paytm · BHIM</small></div>`
    : `<div class="qr-empty">${icon('wallet')}<div><b>UPI QR ke liye UPI ID daalein</b><button class="link" data-act="settings">Settings kholein</button></div></div>`;
  return `<section class="screen done">
    ${head}
    <div class="card inv-card">
      <div class="inv-top">
        <div><span class="eyebrow">${esc(inv.no)}</span><b class="inv-cust">${esc(inv.customer)}</b>
          <small>${when(inv.date)} · ${esc(buyerState(inv, settings) || 'State set nahi')}</small></div>
        <span class="tag ${t.inter ? 'igst' : ''}">${t.inter ? 'IGST' : 'CGST+SGST'}</span>
      </div>
      <ul class="inv-lines">${t.lines.map((l) => `<li><span>${num(l.qty)} × ${esc(l.name)} <small>@ ${rs(l.rate)}</small></span><b>${rs(l.amount)}</b></li>`).join('')}</ul>
      ${totalsHtml(t)}
    </div>
    <button class="btn wa xl" data-act="share-wa">${icon('chat')} WhatsApp pe bhejein</button>
    <div class="btn-row">
      <button class="btn ghost" data-act="pdf">${icon('download')} PDF Download</button>
      ${link ? `<a class="btn ghost" href="${esc(link)}">${icon('wallet')} UPI app</a>` : ''}
    </div>
    <div class="card qr-card">${qr}</div>
    <button class="btn primary xl" data-act="new-bill">${icon('mic')} Naya bill bolein</button>
  </section>`;
}

// --- overlays ---------------------------------------------------------------
function listenSheet() {
  const L = state.listen;
  const hint = {
    order: 'Poora order boliye — customer, item, quantity, rate aur GST',
    edit: 'Badlav boliye — “Quantity 60 kar do”, “Haan confirm”, “Wapas suno”',
    stats: 'Sawaal poochiye — “Is hafte kitne pipe bike?”',
  }[L.mode];
  const live = !L.error;
  return `<div class="overlay" role="dialog" aria-modal="true" aria-label="Voice input">
    <div class="listen">
      <div class="listen-top">
        <span class="rec ${live ? 'on' : ''}">${live ? 'Sun raha hoon…' : 'Ruk gaya'}</span>
        <button class="icon-btn" data-act="listen-cancel" aria-label="Band karein">${icon('x')}</button>
      </div>
      <p class="listen-hint">${hint}</p>
      <div class="live-box" aria-live="polite">
        <span id="live-ph" class="ph" ${L.final || L.interim ? 'hidden' : ''}>${live ? 'Boliye…' : ''}</span>
        <span id="live-final">${esc(L.final)}</span><span id="live-interim" class="interim">${esc(L.interim)}</span>
      </div>
      ${L.error ? `<p class="listen-error">${icon('alert')} ${esc(L.error)}</p>` : ''}
      <div class="listen-mic">
        <button class="mic big ${live ? 'live' : ''}" data-act="${live ? 'listen-stop' : 'listen-rerecord'}" aria-label="${live ? 'Bas, ho gaya' : 'Dobara bolein'}">${icon(live ? 'stop' : 'mic')}</button>
      </div>
      <div class="btn-row">
        <button class="btn ghost" data-act="listen-rerecord">${icon('redo')} Re-record</button>
        ${live ? `<button class="btn primary" data-act="listen-stop">${icon('check')} Bas, ho gaya</button>`
    : `<button class="btn primary" data-act="type">${icon('keyboard')} Type karein</button>`}
      </div>
    </div>
  </div>`;
}

function openType(mode = listenMode()) {
  state.sheet = { type: 'type', mode };
  render();
}

function sheetWrap(title, body) {
  return `<div class="sheet-wrap" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="sheet-backdrop" data-act="close-sheet"></div>
    <div class="sheet"><div class="grabber"></div><h3 id="sheet-title">${title}</h3>${body}</div>
  </div>`;
}

function fieldSheet() {
  const { field, i } = state.sheet;
  const d = state.draft;
  const it = i != null ? d.items[i] : null;
  const actions = `<div class="btn-row"><button class="btn ghost" data-act="close-sheet">Cancel</button><button class="btn go" data-act="qe-save">${icon('check')} Save</button></div>`;
  if (field === 'state') {
    return sheetWrap('Customer ki state', `<select id="qe" class="big-input">${stateOptions(d.customerState || settings.homeState, 'Shop wali state')}</select>
      <p class="muted">Shop: ${esc(settings.homeState || 'set nahi')}. Alag state → IGST, same state → CGST + SGST.</p>${actions}`);
  }
  const conf = {
    customer: ['Customer ka naam', d.customer, 'text'],
    name: ['Item ka naam', it?.name, 'text'],
    qty: [`${esc(it?.name || 'Item')} — quantity`, it?.qty ?? '', 'num'],
    rate: [`${esc(it?.name || 'Item')} — rate (₹ each)`, it?.rate ?? '', 'num'],
  }[field];
  const input = `<input id="qe" class="big-input" ${conf[2] === 'num' ? 'inputmode="decimal"' : 'autocomplete="off"'} enterkeyhint="done" value="${esc(conf[1])}">`;
  const unit = field === 'qty' ? `<label class="fld"><span>Unit</span><select id="qe-unit">${unitOptions(it.unit)}</select></label>` : '';
  return sheetWrap(conf[0], `${input}${unit}${actions}`);
}

function typeSheet() {
  const mode = state.sheet.mode;
  const title = { order: 'Order type karein', edit: 'Badlav type karein', stats: 'Sawaal type karein' }[mode];
  return sheetWrap(title, `<textarea id="type-box" class="big-input" rows="3" placeholder="${esc(EXAMPLES[mode][0])}"></textarea>
    <div class="btn-row"><button class="btn ghost" data-act="close-sheet">Cancel</button><button class="btn primary" data-act="type-go">${icon('check')} Samjho</button></div>
    <p class="muted">Ya example tap karein (Hinglish ya हिंदी):</p>
    <div class="chips wrap">${EXAMPLES[mode].map((x) => `<button class="chip" data-act="example" data-text="${esc(x)}">${esc(x)}</button>`).join('')}</div>`);
}

function settingsSheet() {
  const s = settings;
  return sheetWrap('Settings — ek baar bharein', `<div class="form">
    <label class="fld"><span>Dukaan / firm ka naam</span><input id="s-name" value="${esc(s.shopName)}" placeholder="Mera Store" autocomplete="organization"></label>
    <label class="fld req"><span>UPI ID <em>QR ke liye</em></span><input id="s-upi" value="${esc(s.upiId)}" placeholder="dukaan@okaxis" autocapitalize="off" autocomplete="off"></label>
    <label class="fld req"><span>Aapki state (home state) <em>GST ke liye</em></span><select id="s-state">${stateOptions(s.homeState, 'State chunein')}</select></label>
    <label class="fld"><span>GSTIN (optional)</span><input id="s-gstin" value="${esc(s.gstin)}" placeholder="27ABCDE1234F1Z5" maxlength="15" autocapitalize="characters"></label>
    <label class="fld"><span>Pata / address (optional)</span><input id="s-addr" value="${esc(s.address)}" placeholder="Shop no, market, city"></label>
    <label class="fld"><span>Phone (optional)</span><input id="s-phone" value="${esc(s.phone)}" inputmode="tel"></label>
    <label class="fld"><span>Voice language</span><select id="s-lang">
      <option value="hi-IN" ${s.lang === 'hi-IN' ? 'selected' : ''}>Hindi / Hinglish (hi-IN)</option>
      <option value="en-IN" ${s.lang === 'en-IN' ? 'selected' : ''}>English India (en-IN)</option></select></label>
    <label class="toggle"><input type="checkbox" id="s-speak" ${s.speak ? 'checked' : ''}><span>Bol kar confirm sunayein (read-back)</span></label>
    <p id="s-error" class="form-error" role="alert"></p>
    <button class="btn go xl" data-act="settings-save">${icon('check')} Save</button>
    <button class="link danger" data-act="reset-demo">Naye bills hatao (demo reset)</button>
  </div>`);
}

function sheet() {
  if (state.sheet.type === 'settings') return settingsSheet();
  if (state.sheet.type === 'type') return typeSheet();
  return fieldSheet();
}

// ---------------------------------------------------------------------------
let lastKey = '';
function render() {
  const key = `${state.view}:${state.tab}`;
  const y = key === lastKey ? window.scrollY : 0;
  let body;
  if (state.view === 'confirm' && state.draft) body = viewConfirm();
  else if (state.view === 'edit' && state.draft) body = viewEdit();
  else if (state.view === 'done' && state.invoice) body = viewDone();
  else { state.view = 'home'; body = state.tab === 'stats' ? viewStats() : viewHome(); }
  app.innerHTML = `${topbar()}<main class="main">${body}</main>${dock()}${state.sheet ? sheet() : ''}${state.listen ? listenSheet() : ''}`;
  document.body.classList.toggle('locked', !!(state.sheet || state.listen));
  window.scrollTo(0, y);
  lastKey = key;
  const focus = document.getElementById('qe') || document.getElementById('type-box');
  if (focus) { focus.focus(); focus.select?.(); }
}

const parseNum = (v) => {
  const n = Number(String(v).replace(/[,₹\s]/g, ''));
  return String(v).trim() === '' || Number.isNaN(n) ? null : n;
};

function saveQuickEdit() {
  const { field, i } = state.sheet;
  const d = state.draft;
  const v = document.getElementById('qe').value;
  if (field === 'customer') d.customer = v.trim();
  else if (field === 'state') { d.customerState = v; d.needState = false; }
  else {
    const it = d.items[i];
    if (field === 'name') { it.name = v.trim(); it.hsn = hsnFor(it.name) || it.hsn; }
    if (field === 'qty') { it.qty = parseNum(v); it.unit = document.getElementById('qe-unit')?.value || it.unit; }
    if (field === 'rate') it.rate = parseNum(v);
  }
  state.sheet = null;
  refreshDraft();
}

function saveSettingsForm() {
  const v = (id) => document.getElementById(id)?.value ?? '';
  const upi = v('s-upi').trim();
  const err = document.getElementById('s-error');
  if (upi && !isValidUpi(upi)) { err.textContent = 'UPI ID sahi nahi lag raha — jaise: dukaan@okaxis'; return; }
  settings = {
    ...settings,
    shopName: v('s-name').trim(),
    upiId: upi,
    homeState: v('s-state'),
    gstin: v('s-gstin').trim().toUpperCase(),
    address: v('s-addr').trim(),
    phone: v('s-phone').trim(),
    lang: v('s-lang') || 'hi-IN',
    speak: document.getElementById('s-speak').checked,
  };
  saveSettings(settings);
  if (state.draft && !state.draft.customerState) state.draft.customerState = settings.homeState;
  state.sheet = null;
  toast('Settings save ho gayi ✓');
  render();
}

// ---------------------------------------------------------------------------
// Events
const ACTIONS = {
  mic: () => (listener.active ? listener.stop() : startListening()),
  tab: (el) => { state.tab = el.dataset.v; state.view = 'home'; render(); },
  settings: () => { state.sheet = { type: 'settings' }; render(); },
  type: () => { state.listen && listener.abort(); state.listen = null; openType(); },
  'close-sheet': () => { state.sheet = null; render(); },
  'listen-stop': () => (listener.active ? listener.stop() : (state.listen = null, render())),
  'listen-cancel': () => { listener.abort(); state.listen = null; render(); },
  'listen-rerecord': () => { const m = state.listen?.mode; listener.abort(); startListening(m || listenMode()); },
  rerecord: () => { discardDraft(); startListening('order'); },
  discard: () => { discardDraft(); stopSpeaking(); render(); },
  resume: () => { state.view = 'confirm'; render(); },
  replay: () => state.say && speak(state.say.roman, state.say.hindi),
  field: (el) => { state.sheet = { type: 'field', field: el.dataset.field, i: el.dataset.i != null ? +el.dataset.i : null }; render(); },
  'qe-save': saveQuickEdit,
  gst: (el) => { state.draft.gstRate = Number(el.dataset.v); refreshDraft(); },
  confirm: confirmDraft,
  edit: () => { if (!state.draft.items.length) state.draft.items.push(blankItem()); state.view = 'edit'; render(); },
  'edit-done': () => { state.draft.items = state.draft.items.filter((it) => it.name || it.qty != null || it.rate != null); state.view = 'confirm'; refreshDraft(); },
  'add-item': () => { state.draft.items.push(blankItem()); render(); },
  'del-item': (el) => { state.draft.items.splice(+el.dataset.i, 1); render(); },
  'open-inv': (el) => {
    state.invoice = allInvoices().find((x) => x.id === el.dataset.id);
    state.fromList = true;
    state.view = 'done';
    render();
  },
  home: () => { state.view = 'home'; render(); },
  'new-bill': () => { state.view = 'home'; state.tab = 'bills'; startListening('order'); },
  'share-wa': () => shareWhatsApp(state.invoice),
  pdf: () => downloadPdf(state.invoice),
  range: (el) => { state.range = el.dataset.v; render(); },
  ask: (el) => answerStats(el.dataset.text),
  'type-go': () => {
    const text = document.getElementById('type-box').value;
    const { mode } = state.sheet;
    state.sheet = null;
    render();
    handleUtterance(text, mode);
  },
  example: (el) => {
    const { mode } = state.sheet;
    state.sheet = null;
    render();
    handleUtterance(el.dataset.text, mode);
  },
  'settings-save': saveSettingsForm,
  'reset-demo': () => {
    if (!window.confirm('Aapke banaye saare bills hata dein? (Mock bills rahenge)')) return;
    resetDemo();
    state.sheet = null;
    toast('Demo reset ho gaya');
    render();
  },
};

app.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !app.contains(el)) return;
  const fn = ACTIONS[el.dataset.act];
  if (fn) { e.preventDefault(); fn(el); }
});

app.addEventListener('input', (e) => {
  const el = e.target;
  if (el.id === 's-gstin') {
    const code = el.value.trim().slice(0, 2);
    const match = STATE_NAMES.find((s) => STATE_CODE[s] === code);
    if (match) document.getElementById('s-state').value = match;
    return;
  }
  if (!el.dataset.bind || !state.draft) return;
  const key = el.dataset.bind;
  if (el.dataset.i != null) {
    const it = state.draft.items[+el.dataset.i];
    if (key === 'qty' || key === 'rate') it[key] = parseNum(el.value);
    else it[key] = el.value;
    if (key === 'name') {
      it.hsn = hsnFor(el.value) || it.hsn;
      const hsnInput = app.querySelector(`[data-bind="hsn"][data-i="${el.dataset.i}"]`);
      if (hsnInput && !hsnInput.value) hsnInput.value = it.hsn;
    }
  } else if (key === 'customerState') {
    state.draft.customerState = el.value;
    state.draft.needState = false;
  } else state.draft[key] = el.value;
  const box = document.getElementById('edit-totals');
  if (box) box.outerHTML = totalsHtml(draftTotals(state.draft), 'edit-totals');
});

app.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'qe') { e.preventDefault(); saveQuickEdit(); }
  if (e.key === 'Enter' && e.target.id === 'type-box' && !e.shiftKey) { e.preventDefault(); ACTIONS['type-go'](); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (state.listen) ACTIONS['listen-cancel']();
  else if (state.sheet) ACTIONS['close-sheet']();
});

render();
