// main.js — BolBill app: views, voice flow, follow-up questions, edits, PDF/UPI/WhatsApp.
//
// Flow: pick language → Tap to Speak → live transcript → parse → confirm card
// (tap or voice edits, amber follow-ups for missing fields) → Confirm → GST PDF
// + UPI QR + WhatsApp. A female assistant speaks in the chosen language.

import { parseOrder, interpretCommand, isStatsQuestion, scoreOrder, hsnFor } from './parser.js';
import { computeTotals, inr, num, isValidUpi } from './gst.js';
import {
  loadSettings, saveSettings, allInvoices, createInvoice, resetDemo, invoiceTotals, buyerState, startOfDay, memory, setPaid,
  allPayables, addPayable,
} from './store.js';
import {
  duesIntent, billsForName, duesSummary, reminderText, isUnpaid, payIntent, payablesForName, payablesSummary,
} from './dues.js';
import { cue } from './feedback.js';
import { checkAI, aiStatus, aiParse } from './ai.js';
import { summarize, dailySeries, statsAnswerData, wordAnswer } from './stats.js';
import { filterBills, groupByDay, sumBills, billsCsv } from './history.js';
import { buildInvoicePdf, shareText, paymentLink, shopName } from './invoice.js';
import { qrSvg } from './qr.js';
import { Listener, canListen, speak, stopSpeaking as stopVoice, hasVoiceFor } from './voice.js';
import { t, line, setLang, getLang, LANGS, recognitionTag } from './i18n.js';
import { STATE_NAMES, STATE_CODE, UNIT_LABELS, GST_SLABS } from './lexicon.js';
import { icon } from './icons.js';

const app = document.getElementById('app');
const listener = new Listener();
let settings = loadSettings();
setLang(settings.uiLang || 'en');

const state = {
  tab: 'home', // home | bills (history) | stats
  history: { q: '', period: 'all', samples: true, unpaid: false }, // bill history filters
  scrollBack: 0,
  view: 'home', // home | confirm | edit | done
  range: 'week', // stats range: today | week
  draft: null, // bill being confirmed
  awaiting: null, // { field, index } the follow-up question we asked
  say: null, // last spoken line { text, en }
  invoice: null, // saved invoice shown on the done screen
  fromList: false,
  listen: null, // { mode, final, interim, error }
  sheet: settings.uiLang ? null : { type: 'lang', first: true }, // first launch: choose language
  statsQA: [],
};

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const rs = (n) => `₹${inr(n)}`;
const lang = () => getLang();
const avatarClass = (name) => `av-${[...String(name)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7) % 6}`;

// ---------------------------------------------------------------------------
// Draft helpers
const blankItem = () => ({ name: '', qty: null, rate: null, unit: 'pcs', hsn: '' });
const toDraftItem = (it) => ({ name: it.name || '', qty: it.qty, rate: it.rate, unit: it.unit || 'pcs', hsn: it.hsn || hsnFor(it.name) });

function draftFrom(o) {
  return applyMemory({
    customer: o.customer || '',
    mobile: '',
    customerState: o.customerState || (o.inter ? '' : settings.homeState || ''),
    stateLocked: !!o.customerState, // spoken explicitly — memory must not override
    needState: !!o.inter && !o.customerState,
    gstRate: o.gstRate,
    items: o.items.map(toDraftItem),
    transcript: o.transcript,
    lastHeard: o.transcript,
  });
}

// --- memory: last price per item, saved details per returning customer -------
let mem = null;
const getMem = () => {
  if (!mem) mem = memory(allInvoices());
  return mem;
};
const feedbackOn = () => settings.sounds !== false;

/** Fill a draft from earlier bills: missing item rates, and a returning customer's state + mobile. */
function applyMemory(d) {
  const m = getMem();
  const c = m.customers.get(String(d.customer || '').trim().toLowerCase());
  d.returning = !!c;
  if (!d.stateLocked) {
    if (c?.state) {
      d.customerState = c.state;
      d.stateFromMemory = true;
      if (c.state !== settings.homeState) d.needState = false;
    } else if (d.stateFromMemory) {
      d.customerState = settings.homeState || '';
      d.stateFromMemory = false;
    }
  }
  if (c?.mobile && !d.mobile) d.mobile = c.mobile;
  d.items.forEach((it) => {
    const r = it.name && m.rates.get(it.name.trim().toLowerCase());
    if (r && (it.rate == null || it.rate === '')) {
      it.rate = r.rate;
      it.rateFromMemory = true;
      if (!it.hsn) it.hsn = r.hsn;
    }
  });
  return d;
}

/** Known customers that look like what was said ("Sharma" → "Sharma Traders"). */
function customerSuggestions(name) {
  const q = String(name || '').trim().toLowerCase();
  if (!q) return [];
  const first = q.split(/\s+/)[0];
  return [...getMem().customers.values()].filter((c) => {
    const k = c.name.toLowerCase();
    return k !== q && (k.includes(q) || q.includes(k) || (first.length >= 3 && k.split(/\s+/)[0] === first));
  }).slice(0, 3);
}
const recentCustomers = () => [...getMem().customers.values()].slice(0, 8);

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

// --- spoken lines (in the chosen language, with an English copy) -------------
function followUp(m) {
  const name = (m.index != null && state.draft.items[m.index]?.name) || '';
  const key = { customer: 'say.customer', items: 'say.items', item: 'say.item', qty: 'say.qty', rate: 'say.rate', gst: 'say.gst', state: 'say.state' }[m.field];
  return line((tt) => tt(key, name || tt('item')));
}

function readback(d) {
  const tot = draftTotals(d);
  return line((tt) => tt(
    'say.readback',
    d.customer,
    d.items.map((it) => tt('say.line', num(it.qty), it.name.toLowerCase(), inr(it.rate))).join(tt('say.and')),
    num(d.gstRate),
    tot.inter ? 'IGST' : 'GST',
    inr(tot.total),
  ));
}

// --- assistant voice + Siri-style caption ------------------------------------
const assist = document.getElementById('assist');
let assistTimer = null;
let warnedNoVoice = '';
function showAssist(text) {
  clearTimeout(assistTimer);
  assist.querySelector('p').textContent = text;
  assist.hidden = false;
  requestAnimationFrame(() => assist.classList.add('on'));
}
function hideAssist() {
  assist.classList.remove('on');
  assistTimer = setTimeout(() => { assist.hidden = true; }, 250);
}
function say(l) {
  if (lang() !== 'en' && !hasVoiceFor(lang()) && warnedNoVoice !== lang()) {
    warnedNoVoice = lang();
    setTimeout(() => toast(t('noTtsToast')), 400);
  }
  speak(l, { lang: lang(), onStart: () => showAssist(l.text), onEnd: hideAssist });
}
function stopSpeaking() {
  stopVoice();
  hideAssist();
}
assist.addEventListener('click', stopSpeaking);

function talk(l) {
  if (!l) return;
  state.say = l;
  if (settings.speak) say(l);
}

/** Re-check the draft after any change; speak a read-back or the next follow-up question. */
function refreshDraft({ speakMode = null, changes = [] } = {}) {
  draftRev += 1;
  const miss = missingFields(state.draft);
  state.awaiting = miss[0] || null;
  if (speakMode === 'readback') {
    talk(miss.length ? followUp(miss[0]) : readback(state.draft));
  } else if (speakMode === 'patch') {
    if (miss.length) {
      const f = followUp(miss[0]);
      talk({ text: `${t('say.ok')} ${f.text}`, en: `Okay. ${f.en}` });
    } else {
      const tot = draftTotals(state.draft);
      talk(line((tt) => tt('say.changed', changes.map(([k, v]) => tt(k, v)).join(', '), inr(tot.total))));
    }
  }
  render();
}

function applyPatch(p) {
  const d = state.draft;
  const ch = [];
  if (p.customer != null) { d.customer = p.customer; ch.push(['say.chCustomer', p.customer]); }
  if (p.customerState) {
    d.customerState = p.customerState;
    d.stateLocked = true;
    d.stateFromMemory = false;
    d.needState = false;
    ch.push(['say.chState', p.customerState]);
    if (settings.homeState && p.customerState !== settings.homeState) ch.push(['say.chIgst']);
  }
  if (p.needState) d.needState = true;
  if (p.gstRate != null) { d.gstRate = p.gstRate; ch.push(['say.chGst', num(p.gstRate)]); }
  for (const ip of p.items || []) {
    while (d.items.length <= ip.index) d.items.push(blankItem());
    const it = d.items[ip.index];
    if (ip.name != null) {
      it.name = ip.name;
      it.hsn = hsnFor(ip.name) || it.hsn;
      if (it.rateFromMemory && ip.rate == null) { it.rate = null; it.rateFromMemory = false; }
      ch.push(['say.chItem', ip.name]);
    }
    if (ip.qty != null) { it.qty = ip.qty; ch.push(['say.chQty', num(ip.qty)]); }
    if (ip.rate != null) { it.rate = ip.rate; it.rateFromMemory = false; ch.push(['say.chRate', inr(ip.rate)]); }
  }
  applyMemory(d);
  return ch;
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
  const o = parseOrder(text, lang());
  return !!o.customer && o.items.some((it) => it.qty != null);
}

function handleUtterance(raw, mode, alts = [raw]) {
  const text = String(raw || '').trim();
  if (!text) return;
  if ((state.view === 'confirm' || state.view === 'edit') && state.draft) { handleCommand(text); return; }
  if (interpretCommand(text, { items: [] }, null, lang()).action === 'rerecord') { startListening('order'); return; }
  // Money the shop owes ("Gupta ko 5000 dene hain") — unless it's really an order ("… 50 pipe dena hai …")
  const pay = payIntent(text, lang());
  if (pay && !hasNamedItem(text) && handlePay(pay, text)) return;
  const dues = duesIntent(text, lang());
  if (dues === 'ask') { answerDues(); return; }
  // "Ashirvad ka paisa chuka diya": if the name is a supplier, it's money we paid out
  if (dues === 'paid' && state.view !== 'done' && handlePay({ action: 'paid' }, text)) return;
  if (dues && !looksLikeOrder(text)) { markDues(dues, text); return; }
  if (isStatsQuestion(text, lang()) || (mode === 'stats' && !looksLikeOrder(text))) { answerStats(text); return; }
  newOrder(text, alts);
}

const hasNamedItem = (text) => parseOrder(text, lang()).items.some((it) => it.name && it.qty != null);

// --- to pay (the shop owes suppliers) ----------------------------------------
/** Handle "Gupta ko 5000 dene hain" / "Gupta ko de diya" / "kisko kitna dena hai?". Returns false if not ours. */
function handlePay(p, text) {
  const list = allPayables();
  if (p.action === 'ask') {
    const s = payablesSummary(list);
    const top = s.suppliers[0];
    talk(s.count
      ? line((tt) => tt('say.toPay', inr(s.total), s.suppliers.length, top.name, inr(top.total)))
      : line((tt) => tt('say.nothingToPay')));
    state.tab = 'home';
    state.view = 'home';
    render();
    return true;
  }
  if (p.action === 'paid') {
    const hit = payablesForName(list, text, lang());
    if (!hit) return false; // not a supplier — let the customer side handle it
    hit.items.forEach((x) => setPaid(x.id, true));
    cue('success', feedbackOn());
    talk(line((tt) => tt('say.payDone', hit.name)));
    state.tab = 'home';
    state.view = 'home';
    render();
    return true;
  }
  // add: reuse a known supplier's full name ("Ashirvad" → "Ashirvad Pipes Depot")
  const known = payablesForName(list, text, lang());
  const name = known ? known.name : p.name;
  if (!p.amount || !name) {
    state.sheet = { type: 'payable', name: name || '', amount: p.amount || '' };
    talk(line((tt) => tt('say.payNeed')));
    render();
    return true;
  }
  addPayable({ name, amount: p.amount });
  cue('success', feedbackOn());
  talk(line((tt) => tt('say.payAdded', name, inr(p.amount))));
  state.tab = 'home';
  state.view = 'home';
  render();
  return true;
}

function markSupplierPaid(name) {
  const s = payablesSummary(allPayables()).suppliers.find((x) => x.name === name);
  if (!s) return;
  s.items.forEach((p) => setPaid(p.id, true));
  cue('success', feedbackOn());
  toast(t('say.payDone', s.name));
  render();
}

function savePayable() {
  const name = document.getElementById('pa-name').value.trim();
  const amount = parseNum(document.getElementById('pa-amt').value);
  if (!name || !amount || amount <= 0) { toast(t('say.payNeed')); return; }
  addPayable({ name, amount });
  state.sheet = null;
  cue('success', feedbackOn());
  toast(t('say.payAdded', name, inr(amount)));
  render();
}

// --- udhaar (credit) --------------------------------------------------------
/** "Kiska paisa baaki hai?" → speak the total and open the unpaid bills. */
function answerDues() {
  const s = duesSummary(allInvoices(), settings);
  const top = s.customers[0];
  const l = s.count
    ? line((tt) => tt('say.dues', inr(s.total), s.customers.length, top.name, inr(top.total)))
    : line((tt) => tt('say.noDues'));
  state.tab = 'bills';
  state.view = 'home';
  state.history = { ...state.history, unpaid: !!s.count, period: 'all' };
  talk(l);
  render();
}

/** "Sharma ka paisa baaki" / "paisa aa gaya": the open bill, or the customer named. */
function markDues(intent, text) {
  const target = state.view === 'done' && state.invoice
    ? { name: state.invoice.customer, bills: [state.invoice] }
    : billsForName(allInvoices(), text, lang(), intent);
  if (!target) { talk(line((tt) => tt('say.duesWhich'))); render(); return; }
  target.bills.forEach((b) => setPaid(b.id, intent === 'paid'));
  if (state.invoice) state.invoice = allInvoices().find((x) => x.id === state.invoice.id) || state.invoice;
  cue('success', feedbackOn());
  talk(line((tt) => tt(intent === 'paid' ? 'say.markedPaid' : 'say.markedUnpaid', target.name)));
  render();
}

function setInvoicePaid(paid) {
  setPaid(state.invoice.id, paid);
  state.invoice = allInvoices().find((x) => x.id === state.invoice.id) || state.invoice;
  cue('success', feedbackOn());
  talk(line((tt) => tt(paid ? 'say.markedPaid' : 'say.markedUnpaid', state.invoice.customer)));
  render();
}

/** Open WhatsApp with a reminder for everything this customer owes. */
function remindCustomer(name) {
  const cust = duesSummary(allInvoices(), settings).customers.find((c) => c.name.toLowerCase() === String(name).toLowerCase());
  if (!cust) return;
  const text = reminderText(cust, settings, (k, ...a) => t(k, ...a));
  const phone = cust.mobile ? `91${cust.mobile}` : '';
  window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, '_blank', 'noopener');
}

let draftRev = 0; // bumps on every draft change, so a late AI answer never overwrites an edit

function notUnderstood(text) {
  cue('error', feedbackOn());
  talk(line((tt) => tt('say.notUnderstood')));
  toast(t('notUnderstoodToast', text));
  render();
}

async function newOrder(text, alts) {
  const parsed = [...new Set([text, ...(alts || [])])].filter(Boolean).map((x) => parseOrder(x, lang()));
  const best = parsed.reduce((a, b) => (scoreOrder(b) > scoreOrder(a) ? b : a));
  best.transcript = text;
  const localEmpty = !best.customer && !best.items.length && best.gstRate == null;
  const useAI = aiStatus() === 'on';
  if (localEmpty && !useAI) { notUnderstood(text); return; }
  state.draft = draftFrom(best);
  state.draft.unpaid = duesIntent(text, lang()) === 'unpaid'; // "… 18% GST, udhaar"
  state.view = 'confirm';
  if (!useAI) { refreshDraft({ speakMode: 'readback' }); return; }

  // Show the instant local parse, let the AI refine it, then read the bill back once.
  const draft = state.draft;
  draft.aiChecking = true;
  const rev = ++draftRev;
  render();
  const ai = await aiParse(text, lang(), settings.homeState);
  if (state.draft !== draft) return; // confirmed or discarded meanwhile
  if (rev !== draftRev) { // the shopkeeper edited meanwhile - their version wins
    draft.aiChecking = false;
    render();
    return;
  }
  if (ai && (ai.customer || ai.items.length)) {
    state.draft = mergeAI(draft, ai);
  } else {
    draft.aiChecking = false;
    if (localEmpty) { discardDraft(); notUnderstood(text); return; }
  }
  refreshDraft({ speakMode: 'readback' });
}

/** AI fields win where present; the local parse fills any gaps; memory fills prices / states. */
function mergeAI(local, ai) {
  const d = draftFrom({
    customer: ai.customer || local.customer,
    customerState: ai.customerState || (local.stateLocked ? local.customerState : null),
    inter: ai.inter || local.needState,
    gstRate: ai.gstRate ?? local.gstRate,
    items: ai.items.length ? ai.items : local.items.map((it) => ({ ...it, rate: it.rateFromMemory ? null : it.rate })),
    transcript: local.transcript,
  });
  d.lastHeard = local.lastHeard;
  d.unpaid = local.unpaid;
  d.aiChecked = true;
  return d;
}

function handleCommand(text) {
  const r = interpretCommand(text, state.draft, state.awaiting, lang());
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
      talk(line((tt) => tt('say.cancelled')));
      render();
      return;
    case 'replace':
      state.draft = draftFrom(r.order);
      refreshDraft({ speakMode: 'readback' });
      return;
    case 'append': {
      r.items.forEach((it) => state.draft.items.push(toDraftItem(it)));
      if (r.gstRate != null) state.draft.gstRate = r.gstRate;
      applyMemory(state.draft);
      const tot = draftTotals(state.draft);
      const missing = missingFields(state.draft);
      if (missing.length) { refreshDraft({ speakMode: 'patch' }); return; }
      state.awaiting = null;
      talk(line((tt) => tt('say.changed', tt('say.added', r.items.map((i) => `${num(i.qty)} ${i.name.toLowerCase()}`).join(', ')), inr(tot.total))));
      render();
      return;
    }
    case 'patch':
      refreshDraft({ speakMode: 'patch', changes: applyPatch(r.patch) });
      return;
    default: {
      // "udhaar rakho" / "paid" while the bill is open: set how it's paid
      const dues = duesIntent(text, lang());
      if (dues === 'unpaid' || dues === 'paid') {
        state.draft.unpaid = dues === 'unpaid';
        talk(line((tt) => tt(dues === 'unpaid' ? 'say.markedUnpaid' : 'say.markedPaid', state.draft.customer || '')));
      } else {
        talk(line((tt) => tt('say.notUnderstoodCmd')));
      }
      render();
    }
  }
}

function confirmDraft() {
  const miss = missingFields(state.draft);
  state.view = 'confirm';
  if (miss.length) {
    state.awaiting = miss[0];
    cue('error', feedbackOn());
    talk(followUp(miss[0]));
    toast(t('amberToast'));
    render();
    return;
  }
  const inv = createInvoice(state.draft, settings);
  mem = null; // new prices / customer details are remembered from now on
  cue('success', feedbackOn());
  state.invoice = inv;
  state.fromList = false;
  state.draft = null;
  state.awaiting = null;
  state.view = 'done';
  const tot = invoiceTotals(inv, settings);
  talk(line((tt) => tt(isUnpaid(inv) ? 'say.doneUnpaid' : 'say.done', inr(tot.total))));
  render();
}

function answerStats(text) {
  const d = statsAnswerData(text, allInvoices(), settings, new Date(), lang());
  const l = line((tt) => wordAnswer(d, tt));
  state.statsQA = [{ q: text, a: l.text }, ...state.statsQA].slice(0, 3);
  state.tab = 'stats';
  state.view = 'home';
  talk(l);
  render();
}

// ---------------------------------------------------------------------------
// Listening
const listenMode = () => ((state.view === 'confirm' || state.view === 'edit') ? 'edit' : state.tab === 'stats' && state.view === 'home' ? 'stats' : 'order');

function startListening(mode = listenMode()) {
  stopSpeaking();
  if (!canListen || !window.isSecureContext) {
    openType(mode);
    toast(!canListen ? t('noVoiceToast') : t('httpsToast'));
    return;
  }
  state.listen = { mode, final: '', interim: '', error: '' };
  state.sheet = null;
  render();
  cue('start', feedbackOn());
  listener.start({
    lang: recognitionTag(lang()),
    onUpdate: (final, interim) => {
      if (!state.listen) return;
      state.listen.final = final;
      state.listen.interim = interim;
      paintLive();
    },
    onLevel: paintLevel,
    onDone: (text, alts) => {
      const m = state.listen?.mode || mode;
      if (!text) { showListenError('no-speech'); return; }
      cue('stop', feedbackOn());
      state.listen = null;
      render();
      handleUtterance(text, m, alts);
    },
    onError: showListenError,
  });
}

// Live mic meter: bars taller in the middle, like a voice waveform.
const LEVEL_BARS = 23;
const LEVEL_SHAPE = Array.from({ length: LEVEL_BARS }, (_, i) => 0.35 + 0.65 * Math.sin((Math.PI * (i + 0.5)) / LEVEL_BARS));
function paintLevel(level) {
  const box = document.getElementById('level');
  if (!box) return;
  box.classList.toggle('hearing', level > 0.12);
  box.querySelectorAll('i').forEach((bar, i) => {
    const jitter = 0.75 + Math.random() * 0.5;
    bar.style.transform = `scaleY(${Math.max(0.08, Math.min(1, level * LEVEL_SHAPE[i] * jitter * 1.3))})`;
  });
}

function showListenError(err) {
  cue('error', feedbackOn());
  const msg = t(`errors.${err}`) || t('errors.other', err);
  state.listen = { ...(state.listen || { mode: listenMode(), final: '', interim: '' }), error: msg };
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
  const text = shareText(inv, settings, lang());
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
    toast(t('pdfToast'));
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
  if (days === 0) return `${t('today')} ${time}`;
  if (days === 1) return `${t('yesterday')} ${time}`;
  if (days < 7) return t('daysAgo', days);
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

const stateOptions = (selected, placeholder) => `<option value="">${esc(placeholder)}</option>${
  STATE_NAMES.map((s) => `<option value="${esc(s)}" ${s === selected ? 'selected' : ''}>${esc(s)} (${STATE_CODE[s]})</option>`).join('')}`;

const unitOptions = (selected) => UNIT_LABELS.map((u) => `<option ${u === selected ? 'selected' : ''}>${u}</option>`).join('');

function totalsHtml(tot, id = '') {
  const tax = tot.inter
    ? `<div><span>IGST ${num(tot.rate)}%</span><b>${rs(tot.igst)}</b></div>`
    : `<div><span>CGST ${num(tot.rate / 2)}%</span><b>${rs(tot.cgst)}</b></div><div><span>SGST ${num(tot.rate / 2)}%</span><b>${rs(tot.sgst)}</b></div>`;
  return `<div class="totals" ${id ? `id="${id}"` : ''}><div><span>${t('subtotal')}</span><b>${rs(tot.subtotal)}</b></div>${tax}
    <div class="grand"><span>${t('grandTotal')}</span><b>${rs(tot.total)}</b></div></div>`;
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
  const name = shopName(settings);
  return `<header class="topbar">
    <div class="brand"><span class="avatar brand-avatar" aria-hidden="true">${esc(name.trim()[0] || 'B')}</span>
      <div class="brand-text"><b>${esc(name)}</b><small>BolBill · ${esc(t('tagline'))}</small></div></div>
    <div class="top-actions">
      <button class="icon-btn" data-act="lang" aria-label="${esc(t('appLanguage'))}">${icon('globe')}</button>
      <button class="icon-btn" data-act="type" aria-label="${esc(t('typeInstead'))}">${icon('keyboard')}</button>
    </div>
  </header>`;
}

function dock() {
  const editing = state.view === 'confirm' || state.view === 'edit';
  const label = state.listen ? t('micListening') : editing ? t('micEdit') : t('micIdle');
  const on = (x) => (state.view === 'home' && state.tab === x ? 'on' : '');
  const tab = (v, ic, text) => `<button class="tab ${on(v)}" data-act="tab" data-v="${v}" aria-current="${on(v) ? 'page' : 'false'}">${icon(ic)}<span>${esc(text)}</span></button>`;
  return `<nav class="dock" aria-label="Main">
    ${tab('home', 'home', t('tabHome'))}
    ${tab('bills', 'receipt', t('tabBills'))}
    <div class="mic-wrap">
      <button class="mic ${state.listen ? 'live' : ''} ${state.awaiting && !state.listen ? 'attention' : ''}" data-act="mic" aria-label="${esc(label)}">${icon('mic')}</button>
      <span class="mic-label">${esc(label)}</span>
    </div>
    ${tab('stats', 'chart', t('tabStats'))}
    <button class="tab" data-act="settings">${icon('settings')}<span>${esc(t('settings'))}</span></button>
  </nav>`;
}

/** One bill in a list (Home and History). Tapping it opens the bill for PDF / WhatsApp / UPI. */
function billRow(inv) {
  const tot = invoiceTotals(inv, settings);
  const what = inv.items.map((it) => `${num(it.qty)} ${it.name}`).join(', ');
  return `<li><button class="bill-row" data-act="open-inv" data-id="${esc(inv.id)}">
      <span class="avatar ${avatarClass(inv.customer)}" aria-hidden="true">${esc(inv.customer.trim()[0] || '?')}</span>
      <span class="bill-main"><b>${esc(inv.customer)}</b><small>${esc(what)}</small>
        <small class="when">${isUnpaid(inv) ? `<em class="tag due">${esc(t('unpaid'))}</em>` : ''}${inv.mock ? `<em class="tag sample">${esc(t('sample'))}</em>` : ''}${when(inv.date)} · ${esc(inv.no)}</small></span>
      <span class="bill-amt"><b>${rs(tot.total)}</b><small class="tag ${tot.inter ? 'igst' : ''}">${tot.inter ? 'IGST' : 'CGST+SGST'}</small></span>
    </button></li>`;
}

function viewHome() {
  const invoices = allInvoices();
  const today = summarize(invoices, settings, 'today');
  const week = summarize(invoices, settings, 'week');
  const needsSetup = !isValidUpi(settings.upiId) || !settings.homeState;
  const rows = invoices.slice(0, 5).map(billRow).join('');
  const dues = duesSummary(invoices, settings);
  const duesCard = dues.count ? `<div class="card dues-card">
      <div class="dues-head"><div><span class="eyebrow">${icon('wallet')} ${esc(t('toCollect'))}</span><div class="mid">${rs(dues.total)}</div>
        <small>${esc(t('duesLine', dues.count, dues.customers.length))}</small></div>
        <button class="link" data-act="dues-open">${esc(t('seeAll'))} ${icon('back', 'flip')}</button></div>
      <ul class="dues-list">${dues.customers.slice(0, 3).map((c) => `<li><span class="who"><b>${esc(c.name)}</b><small>${esc(t('bills', c.bills.length))}</small></span>
        <b class="amt">${rs(c.total)}</b><button class="btn ghost sm" data-act="remind" data-name="${esc(c.name)}">${icon('chat')} ${esc(t('remind'))}</button></li>`).join('')}</ul>
    </div>` : '';
  const pays = payablesSummary(allPayables());
  const payCard = `<div class="card dues-card pay-card">
      <div class="dues-head"><div><span class="eyebrow">${icon('wallet')} ${esc(t('toPay'))}</span><div class="mid">${rs(pays.total)}</div>
        <small>${esc(pays.count ? t('payLine', pays.suppliers.length) : t('nothingToPay'))}</small></div>
        <button class="link" data-act="pay-add">${icon('plus')} ${esc(t('addPayable'))}</button></div>
      ${pays.count ? `<ul class="dues-list">${pays.suppliers.slice(0, 3).map((s) => `<li><span class="who"><b>${esc(s.name)}</b><small>${when(s.items[0].date)}</small></span>
        <b class="amt">${rs(s.total)}</b><button class="btn ghost sm" data-act="pay-done" data-name="${esc(s.name)}">${icon('check')} ${esc(t('markPaidShort'))}</button></li>`).join('')}</ul>` : ''}
    </div>`;
  return `<section class="screen">
    ${needsSetup ? `<button class="banner" data-act="settings">${icon('alert')}<span><b>${esc(t('setupTitle'))}</b><small>${esc(t('setupBody'))}</small></span><em>${esc(t('setupBtn'))}</em></button>` : ''}
    ${state.draft ? `<button class="banner draft" data-act="resume">${icon('pencil')}<span><b>${esc(t('draftTitle'))}${state.draft.customer ? `: ${esc(state.draft.customer)}` : ''}</b><small>${esc(t('draftBody'))}</small></span><em>${esc(t('draftBtn'))}</em></button>` : ''}
    <div class="card hero">
      <div><span class="eyebrow">${esc(t('todaySales'))}</span><div class="big">${rs(today.revenue)}</div><span class="sub">${esc(t('billsItems', today.bills, num(today.items)))}</span></div>
      <div class="hero-side"><span class="eyebrow">${esc(t('thisWeek'))}</span><div class="mid">${rs(week.revenue)}</div><span class="sub">${esc(t('bills', week.bills))}</span></div>
    </div>
    ${duesCard}
    ${payCard}
    <div class="card hint">
      <span class="eyebrow">${icon('mic')} ${esc(t('hintTitle'))}</span>
      <p class="quote">${esc(t('hintExample'))}</p>
      <button class="link" data-act="type">${icon('keyboard')} ${esc(t('orType'))}</button>
    </div>
    <h2 class="section-title">${esc(t('recentBills'))} <span>${invoices.length}</span>
      <button class="link see-all" data-act="tab" data-v="bills">${esc(t('seeAll'))} ${icon('back', 'flip')}</button></h2>
    <ul class="bill-list">${rows}</ul>
  </section>`;
}

// --- bill history -----------------------------------------------------------
function dayLabel(date) {
  const days = Math.round((startOfDay(new Date()) - date) / 86400000);
  if (days === 0) return t('today');
  if (days === 1) return t('yesterday');
  return date.toLocaleDateString(`${lang()}-IN`, { weekday: 'short', day: 'numeric', month: 'short', year: date.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' });
}

function historyResults() {
  const list = filterBills(allInvoices(), state.history, settings);
  const sum = sumBills(list, settings);
  const summary = `<div class="hist-summary" role="status">
      <div><b>${esc(t('bills', sum.count))}</b><small>${esc(t('totalSales'))}</small><span class="hs-total">${rs(sum.total)}</span></div>
      <div class="hs-tax"><small>GST</small><b>${rs(sum.tax)}</b></div>
    </div>`;
  if (!list.length) {
    return `${summary}<div class="card empty-state">${icon('search')}<p>${esc(t('noMatch'))}</p>
      <button class="btn ghost" data-act="hist-clear">${esc(t('clearFilters'))}</button></div>`;
  }
  return summary + groupByDay(list, settings).map((g) => `<section class="day-group">
      <h3 class="day-head"><span>${esc(dayLabel(g.date))}</span><span>${esc(t('bills', g.bills.length))} · ${rs(g.total)}</span></h3>
      <ul class="bill-list">${g.bills.map(billRow).join('')}</ul>
    </section>`).join('');
}

function viewHistory() {
  const h = state.history;
  const periods = [['all', t('all')], ['today', t('today')], ['week', t('thisWeek')], ['month', t('thisMonth')]];
  return `<section class="screen history">
    <div class="confirm-head">
      <div><span class="eyebrow">${esc(t('tabBills'))}</span><h2>${esc(t('allBills'))}</h2></div>
      <button class="btn ghost" data-act="hist-csv" aria-label="${esc(t('exportCsv'))}">${icon('download')} CSV</button>
    </div>
    <label class="search">${icon('search')}
      <input id="hist-q" type="search" value="${esc(h.q)}" placeholder="${esc(t('searchBills'))}" autocomplete="off" enterkeyhint="search"></label>
    <div class="seg" role="tablist">${periods.map(([v, l]) => `<button role="tab" class="${h.period === v ? 'on' : ''}" data-act="hist-period" data-v="${v}" aria-selected="${h.period === v}">${esc(l)}</button>`).join('')}</div>
    <div class="toggles">
      <label class="toggle small"><input type="checkbox" id="hist-unpaid" ${h.unpaid ? 'checked' : ''}><span>${esc(t('unpaidOnly'))}</span></label>
      <label class="toggle small"><input type="checkbox" id="hist-samples" ${h.samples ? 'checked' : ''}><span>${esc(t('showSamples'))}</span></label>
    </div>
    <div id="hist-results" aria-live="polite">${historyResults()}</div>
  </section>`;
}

/** Re-draw only the results so the search box keeps focus while typing. */
function refreshHistory() {
  const box = document.getElementById('hist-results');
  if (box) box.innerHTML = historyResults();
  else render();
}

function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function chart(series) {
  const max = Math.max(...series.map((s) => s.revenue), 1);
  const peak = series.reduce((a, b) => (b.revenue > a.revenue ? b : a));
  const label = (s) => (s.today ? t('today') : t('days')[s.date.getDay()]);
  return `<div class="chart" role="group" aria-label="${esc(t('dailySales'))}">
    ${series.map((s) => `<div class="bar-col">
      <button class="bar-hit" aria-label="${esc(label(s))}: ${rs(s.revenue)}, ${esc(t('bills', s.bills))}">
        <span class="tip">${rs(s.revenue)}<small>${esc(t('bills', s.bills))}</small></span>
        ${s === peak && s.revenue ? `<span class="bar-val">${rs(s.revenue)}</span>` : ''}
        <span class="bar ${s.today ? 'today' : ''}" style="height:${s.revenue ? Math.max(3, (s.revenue / max) * 100) : 0}%"></span>
      </button>
      <span class="bar-label ${s.today ? 'today' : ''}">${esc(label(s))}</span>
    </div>`).join('')}
  </div>
  <details class="table-view"><summary>${esc(t('asTable'))}</summary>
    <table><thead><tr><th>${esc(t('thDay'))}</th><th>${esc(t('billsLabel'))}</th><th>${esc(t('totalSales'))}</th></tr></thead><tbody>
    ${series.map((s) => `<tr><td>${esc(label(s))} · ${s.date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}</td><td>${s.bills}</td><td>${rs(s.revenue)}</td></tr>`).join('')}
    </tbody></table></details>`;
}

function viewStats() {
  const invoices = allInvoices();
  const s = summarize(invoices, settings, state.range);
  const series = dailySeries(invoices, settings);
  const topMax = Math.max(...s.top.map((e) => e.qty), 1);
  const label = state.range === 'today' ? t('today') : t('weekLabel');
  const top = s.top.slice(0, 5).map((e, i) => `<li>
      <span class="rank">${i + 1}</span>
      <span class="top-main"><b>${esc(e.name)}</b><span class="meter"><span style="width:${(e.qty / topMax) * 100}%"></span></span></span>
      <span class="top-num"><b>${num(e.qty)}</b><small>${esc(e.unit)} · ${rs(e.amount)}</small></span>
    </li>`).join('') || `<li class="empty">${esc(t('noSales'))}</li>`;
  const qa = state.statsQA.map((x) => `<div class="qa"><p class="q">“${esc(x.q)}”</p><p class="a">${icon('speaker')} ${esc(x.a)}</p></div>`).join('');
  return `<section class="screen">
    <div class="seg" role="tablist">
      <button role="tab" class="${state.range === 'today' ? 'on' : ''}" data-act="range" data-v="today" aria-selected="${state.range === 'today'}">${esc(t('today'))}</button>
      <button role="tab" class="${state.range === 'week' ? 'on' : ''}" data-act="range" data-v="week" aria-selected="${state.range === 'week'}">${esc(t('thisWeek'))}</button>
    </div>
    <div class="card stat-hero">
      <span class="eyebrow">${esc(t('totalSales'))} · ${esc(label)}</span>
      <div class="big">${rs(s.revenue)}</div>
      <div class="kpis">
        <div><b>${num(s.items)}</b><small>${esc(t('itemsSold'))}</small></div>
        <div><b>${s.bills}</b><small>${esc(t('billsLabel'))}</small></div>
        <div><b>${rs(s.bills ? Math.round(s.revenue / s.bills) : 0)}</b><small>${esc(t('avgBill'))}</small></div>
      </div>
    </div>
    <div class="card ask">
      <h3>${icon('mic')} ${esc(t('askTitle'))}</h3>
      ${qa}
      <p class="muted">${esc(t('askHint'))}</p>
      <div class="chips wrap">${t('examples.stats').map((q) => `<button class="chip" data-act="ask" data-text="${esc(q)}">${esc(q)}</button>`).join('')}</div>
    </div>
    <div class="card"><h3>${esc(t('topItems'))} <small>${esc(label)}</small></h3><ul class="top-list">${top}</ul></div>
    <div class="card"><h3>${esc(t('dailySales'))} <small>${esc(t('last7'))}</small></h3>${chart(series)}</div>
  </section>`;
}

function viewConfirm() {
  const d = state.draft;
  const tot = draftTotals(d);
  const miss = missingFields(d);
  const M = (f, i) => (miss.some((m) => m.field === f && (i == null || m.index === i)) ? 'missing' : '');
  const A = (f, i) => (state.awaiting && state.awaiting.field === f && (i == null || state.awaiting.index === i) ? 'asking' : '');
  const custState = d.customerState || settings.homeState;
  const supply = !settings.homeState ? t('addShopState') : tot.inter ? t('otherState') : t('sameState');
  const suggest = customerSuggestions(d.customer);
  const items = d.items.map((it, i) => {
    const ln = tot.lines[i];
    return `<div class="item">
      <button class="field ${M('item', i)} ${A('item', i)}" data-act="field" data-field="name" data-i="${i}">
        <span class="label">${esc(t('item'))}${d.items.length > 1 ? ` ${i + 1}` : ''}</span>
        <span class="value">${it.name ? esc(it.name) : esc(t('itemNamePh'))}</span>${icon('pencil', 'edit-ic')}
      </button>
      <div class="nums">
        <button class="num ${M('qty', i)} ${A('qty', i)}" data-act="field" data-field="qty" data-i="${i}">
          <span class="label">${esc(t('qty'))}</span><span class="value">${it.qty != null ? num(it.qty) : '?'}</span><small>${esc(it.unit || 'pcs')}</small></button>
        <span class="op" aria-hidden="true">×</span>
        <button class="num ${M('rate', i)} ${A('rate', i)} ${it.rateFromMemory ? 'remembered' : ''}" data-act="field" data-field="rate" data-i="${i}">
          <span class="label">${esc(t('rate'))}</span><span class="value">${it.rate != null ? rs(it.rate) : '?'}</span>
          <small>${it.rateFromMemory ? `${icon('redo')} ${esc(t('lastPrice'))}` : esc(t('each'))}</small></button>
        <div class="num result"><span class="label">${esc(t('amount'))}</span><span class="value">${rs(ln.amount)}</span></div>
      </div>
    </div>`;
  }).join('') || `<button class="field missing asking" data-act="edit"><span class="label">${esc(t('items'))}</span><span class="value">${esc(t('itemsMissing'))}</span>${icon('plus', 'edit-ic')}</button>`;

  return `<section class="screen confirm">
    <div class="confirm-head">
      <div><span class="eyebrow">${esc(t('step2'))}</span><h2>${esc(t('billSummary'))}</h2>
        ${d.aiChecking ? `<span class="ai-chip busy" role="status">${icon('spark')} ${esc(t('aiChecking'))}</span>`
    : d.aiChecked ? `<span class="ai-chip">${icon('spark')} ${esc(t('aiChecked'))}</span>` : ''}</div>
      <button class="icon-btn" data-act="discard" aria-label="${esc(t('discard'))}">${icon('x')}</button>
    </div>
    ${state.say ? `<div class="say ${miss.length ? 'ask' : ''}">${icon('speaker')}<span>${esc(state.say.text)}</span><button class="link" data-act="replay">${esc(t('hearAgain'))}</button></div>` : ''}
    <p class="heard">${esc(t('youSaid', d.lastHeard || d.transcript || ''))}</p>
    <div class="card bill-card">
      <button class="field big ${M('customer')} ${A('customer')}" data-act="field" data-field="customer">
        <span class="label">${esc(t('customer'))}${d.returning ? ` <em class="badge">${icon('check')} ${esc(t('returning'))}</em>` : ''}</span>
        <span class="value">${d.customer ? esc(d.customer) : esc(t('customerPh'))}</span>${icon('pencil', 'edit-ic')}
      </button>
      ${!d.returning && suggest.length ? `<div class="suggest"><span>${esc(t('didYouMean'))}</span>${suggest.map((c) => `<button class="chip" data-act="pick-customer" data-name="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>` : ''}
      <button class="field slim ${M('state')} ${A('state')}" data-act="field" data-field="state">
        <span class="label">${esc(t('state'))}</span><span class="value">${esc(custState || t('notSet'))} <small>${esc(supply)}</small></span>${icon('pencil', 'edit-ic')}
      </button>
      ${items}
      <div class="gst ${M('gst')} ${A('gst')}">
        <span class="label">${esc(t('gstRate'))}${d.gstRate == null ? esc(t('gstAsk')) : ''}</span>
        <div class="chips">${gstChips(d.gstRate)}</div>
      </div>
      <div class="pay-toggle">
        <span class="label">${esc(t('payment'))}</span>
        <div class="chips two">
          <button class="chip ${d.unpaid ? '' : 'on'}" data-act="pay-now" aria-pressed="${!d.unpaid}">${esc(t('paidNow'))}</button>
          <button class="chip ${d.unpaid ? 'on due' : ''}" data-act="pay-later" aria-pressed="${!!d.unpaid}">${esc(t('payLater'))}</button>
        </div>
      </div>
      ${totalsHtml(tot)}
    </div>
    <div class="btn-row">
      <button class="btn ghost" data-act="edit">${icon('pencil')} ${esc(t('editManually'))}</button>
      <button class="btn ghost" data-act="rerecord">${icon('redo')} ${esc(t('rerecord'))}</button>
    </div>
    <p class="voice-tip">${icon('mic')} ${esc(t('voiceTip'))}</p>
    ${actionBar(tot, miss.length, 'confirm', t('confirmShort'))}
  </section>`;
}

/** Always-visible bar above the mic: grand total + the main action (no scrolling to confirm). */
function actionBar(tot, missing, act, label) {
  const note = missing ? `<small class="ab-miss">${icon('alert')} ${esc(t('toFill', missing))}</small>` : `<small>${tot.inter ? 'IGST' : 'CGST + SGST'}</small>`;
  return `<div class="action-bar" role="region" aria-label="${esc(t('grandTotal'))}">
    <div class="ab-total"><span class="label">${esc(t('grandTotal'))}</span><b id="bar-total">${rs(tot.total)}</b>${note}</div>
    <button class="btn primary" data-act="${act}">${icon('check')} ${esc(label)}</button>
  </div>`;
}

function viewEdit() {
  const d = state.draft;
  const items = d.items.map((it, i) => `<div class="edit-item">
      <div class="edit-item-head"><b>${esc(t('itemN', i + 1))}</b>
        <button class="icon-btn small" data-act="del-item" data-i="${i}" aria-label="${esc(t('removeItem', i + 1))}">${icon('trash')}</button></div>
      <label class="fld"><span>${esc(t('fieldTitle.name'))}</span><input data-bind="name" data-i="${i}" value="${esc(it.name)}" autocomplete="off"></label>
      <div class="grid3">
        <label class="fld"><span>${esc(t('qty'))}</span><input data-bind="qty" data-i="${i}" inputmode="decimal" value="${it.qty ?? ''}"></label>
        <label class="fld"><span>${esc(t('unit'))}</span><select data-bind="unit" data-i="${i}">${unitOptions(it.unit)}</select></label>
        <label class="fld"><span>${esc(t('rateRs'))}</span><input data-bind="rate" data-i="${i}" inputmode="decimal" value="${it.rate ?? ''}"></label>
      </div>
      <label class="fld"><span>${esc(t('hsn'))}</span><input data-bind="hsn" data-i="${i}" inputmode="numeric" value="${esc(it.hsn)}"></label>
    </div>`).join('');
  return `<section class="screen edit">
    <div class="confirm-head">
      <div><span class="eyebrow">${esc(t('editManually'))}</span><h2>${esc(t('editTitle'))}</h2></div>
      <button class="icon-btn" data-act="edit-done" aria-label="${esc(t('back'))}">${icon('x')}</button>
    </div>
    <div class="card form">
      <label class="fld"><span>${esc(t('fieldTitle.customer'))}</span><input data-bind="customer" value="${esc(d.customer)}" autocomplete="off" list="cust-list"></label>
      <datalist id="cust-list">${recentCustomers().map((c) => `<option value="${esc(c.name)}">`).join('')}</datalist>
      <label class="fld"><span>${esc(t('customerMobile'))}</span><input data-bind="mobile" inputmode="tel" value="${esc(d.mobile)}" placeholder="98XXXXXXXX"></label>
      <label class="fld"><span>${esc(t('fieldTitle.state'))}</span><select data-bind="customerState">${stateOptions(d.customerState || settings.homeState, t('sameAsShop'))}</select></label>
      <div class="fld"><span>${esc(t('gstRate'))}</span><div class="chips">${gstChips(d.gstRate)}</div></div>
    </div>
    ${items}
    <button class="btn ghost wide" data-act="add-item">${icon('plus')} ${esc(t('addItem'))}</button>
    <div class="card">${totalsHtml(draftTotals(d), 'edit-totals')}</div>
    ${actionBar(draftTotals(d), 0, 'edit-done', t('save'))}
  </section>`;
}

function viewDone() {
  const inv = state.invoice;
  const tot = invoiceTotals(inv, settings);
  const link = paymentLink(inv, settings);
  const head = state.fromList
    ? `<button class="back" data-act="back-list">${icon('back')} ${esc(t(state.tab === 'bills' ? 'allBills' : 'tabHome'))}</button>`
    : `<div class="done-badge">${icon('check')}</div><h2 class="done-title">${esc(t('billCreated'))}</h2>`;
  const qr = link
    ? `<div class="qr">${qrSvg(link, { label: `UPI QR ${rs(tot.total)}` })}</div>
       <div class="qr-info"><b>${esc(t('scanToPay'))}</b><small>${esc(settings.upiId)}</small><span class="qr-amt">${rs(tot.total)}</span><small>${esc(t('upiApps'))}</small></div>`
    : `<div class="qr-empty">${icon('wallet')}<div><b>${esc(t('addUpi'))}</b><button class="link" data-act="settings">${esc(t('openSettings'))}</button></div></div>`;
  return `<section class="screen done">
    ${head}
    <div class="card inv-card">
      <div class="inv-top">
        <div><span class="eyebrow">${esc(inv.no)}</span><b class="inv-cust">${esc(inv.customer)}</b>
          <small>${when(inv.date)} · ${esc(buyerState(inv, settings) || t('stateNotSet'))}</small></div>
        <span class="tag ${tot.inter ? 'igst' : ''}">${tot.inter ? 'IGST' : 'CGST+SGST'}</span>
      </div>
      <ul class="inv-lines">${tot.lines.map((l) => `<li><span>${num(l.qty)} × ${esc(l.name)} <small>@ ${rs(l.rate)}</small></span><b>${rs(l.amount)}</b></li>`).join('')}</ul>
      ${totalsHtml(tot)}
    </div>
    <div class="pay-status ${isUnpaid(inv) ? 'due' : 'paid'}" role="status">
      <span>${icon(isUnpaid(inv) ? 'alert' : 'check')} ${esc(isUnpaid(inv) ? t('unpaid') : t('paidLabel'))}</span>
      <button class="link" data-act="${isUnpaid(inv) ? 'mark-paid' : 'mark-unpaid'}">${esc(isUnpaid(inv) ? t('markPaid') : t('markUnpaid'))}</button>
    </div>
    ${isUnpaid(inv) ? `<button class="btn ghost wide" data-act="remind" data-name="${esc(inv.customer)}">${icon('chat')} ${esc(t('remind'))}</button>` : ''}
    <button class="btn wa xl" data-act="share-wa">${icon('chat')} ${esc(t('shareWa'))}</button>
    <div class="btn-row">
      <button class="btn ghost" data-act="pdf">${icon('download')} ${esc(t('downloadPdf'))}</button>
      ${link ? `<a class="btn ghost" href="${esc(link)}">${icon('wallet')} ${esc(t('upiApp'))}</a>` : ''}
    </div>
    <div class="card qr-card">${qr}</div>
    <button class="btn primary xl" data-act="new-bill">${icon('mic')} ${esc(t('newBill'))}</button>
  </section>`;
}

// --- overlays ---------------------------------------------------------------
function listenSheet() {
  const L = state.listen;
  const live = !L.error;
  return `<div class="overlay" role="dialog" aria-modal="true" aria-label="Voice input">
    <div class="listen">
      <div class="listen-top">
        <span class="rec ${live ? 'on' : ''}">${esc(live ? t('micListening') : t('stopped'))}</span>
        <button class="icon-btn" data-act="listen-cancel" aria-label="${esc(t('close'))}">${icon('x')}</button>
      </div>
      <p class="listen-hint">${esc(t(`listenHint.${L.mode}`))}</p>
      <div class="live-box" aria-live="polite">
        <span id="live-ph" class="ph" ${L.final || L.interim ? 'hidden' : ''}>${live ? esc(t('speakNow')) : ''}</span>
        <span id="live-final">${esc(L.final)}</span><span id="live-interim" class="interim">${esc(L.interim)}</span>
      </div>
      ${L.error ? `<p class="listen-error">${icon('alert')} ${esc(L.error)}</p>` : `<div class="level" id="level" aria-hidden="true">${'<i></i>'.repeat(LEVEL_BARS)}</div>`}
      <div class="listen-mic">
        <button class="mic big ${live ? 'live' : ''}" data-act="${live ? 'listen-stop' : 'listen-rerecord'}" aria-label="${esc(live ? t('done') : t('rerecord'))}">${icon(live ? 'stop' : 'mic')}</button>
      </div>
      <div class="btn-row">
        <button class="btn ghost" data-act="listen-rerecord">${icon('redo')} ${esc(t('rerecord'))}</button>
        ${live ? `<button class="btn primary" data-act="listen-stop">${icon('check')} ${esc(t('done'))}</button>`
    : `<button class="btn primary" data-act="type">${icon('keyboard')} ${esc(t('typeInstead'))}</button>`}
      </div>
    </div>
  </div>`;
}

function openType(mode = listenMode()) {
  state.sheet = { type: 'type', mode };
  render();
}

function sheetWrap(title, body, { dismissable = true, cls = '' } = {}) {
  return `<div class="sheet-wrap ${cls}" role="dialog" aria-modal="true" aria-labelledby="sheet-title">
    <div class="sheet-backdrop" ${dismissable ? 'data-act="close-sheet"' : ''}></div>
    <div class="sheet"><div class="grabber"></div><h3 id="sheet-title">${title}</h3>${body}</div>
  </div>`;
}

function langSheet() {
  const first = state.sheet.first;
  const current = settings.uiLang || 'en';
  const buttons = LANGS.map(([code, native, english]) => `<button class="lang-btn ${code === current && !first ? 'on' : ''}" data-act="pick-lang" data-v="${code}" lang="${code}">
      <b>${esc(native)}</b><small>${esc(english)}</small></button>`).join('');
  const title = first ? 'Choose your language · अपनी भाषा चुनें' : esc(t('chooseLang'));
  return sheetWrap(title, `<p class="muted">${esc(first ? 'You can change this later in Settings.' : t('chooseLangSub'))}</p>
    <div class="lang-grid">${buttons}</div>`, { dismissable: !first, cls: first ? 'first-run' : '' });
}

function fieldSheet() {
  const { field, i } = state.sheet;
  const d = state.draft;
  const it = i != null ? d.items[i] : null;
  const actions = `<div class="btn-row"><button class="btn ghost" data-act="close-sheet">${esc(t('cancel'))}</button><button class="btn primary" data-act="qe-save">${icon('check')} ${esc(t('save'))}</button></div>`;
  if (field === 'state') {
    return sheetWrap(esc(t('fieldTitle.state')), `<select id="qe" class="big-input">${stateOptions(d.customerState || settings.homeState, t('sameAsShop'))}</select>
      <p class="muted">${esc(t('shopStateNote', settings.homeState || t('notSet')))}</p>${actions}`);
  }
  const itemName = it?.name || t('item');
  const conf = {
    customer: [t('fieldTitle.customer'), d.customer, 'text'],
    name: [t('fieldTitle.name'), it?.name, 'text'],
    qty: [t('fieldTitle.qty', itemName), it?.qty ?? '', 'num'],
    rate: [t('fieldTitle.rate', itemName), it?.rate ?? '', 'num'],
  }[field];
  const input = `<input id="qe" class="big-input" ${conf[2] === 'num' ? 'inputmode="decimal"' : 'autocomplete="off"'} enterkeyhint="done" value="${esc(conf[1])}">`;
  const unit = field === 'qty' ? `<label class="fld"><span>${esc(t('unit'))}</span><select id="qe-unit">${unitOptions(it.unit)}</select></label>` : '';
  const recent = field === 'customer' && recentCustomers().length
    ? `<p class="muted">${esc(t('recentCustomers'))}</p><div class="chips wrap" id="cust-chips">${recentCustomers().map((c) => `<button class="chip" data-act="pick-customer" data-name="${esc(c.name)}">${esc(c.name)}</button>`).join('')}</div>`
    : '';
  return sheetWrap(esc(conf[0]), `${input}${unit}${actions}${recent}`);
}

function typeSheet() {
  const { mode } = state.sheet;
  const examples = t(`examples.${mode}`);
  return sheetWrap(esc(t(`typeTitle.${mode}`)), `<textarea id="type-box" class="big-input" rows="3" placeholder="${esc(examples[0])}"></textarea>
    <div class="btn-row"><button class="btn ghost" data-act="close-sheet">${esc(t('cancel'))}</button><button class="btn primary" data-act="type-go">${icon('check')} ${esc(t('go'))}</button></div>
    <p class="muted">${esc(t('orExample'))}</p>
    <div class="chips wrap">${examples.map((x) => `<button class="chip" data-act="example" data-text="${esc(x)}">${esc(x)}</button>`).join('')}</div>`);
}

function settingsSheet() {
  const s = settings;
  return sheetWrap(esc(t('settingsTitle')), `<div class="form">
    <label class="fld"><span>${esc(t('appLanguage'))}</span><select id="s-lang">${LANGS.map(([code, native, english]) => `<option value="${code}" ${code === (s.uiLang || 'en') ? 'selected' : ''}>${esc(native)} — ${esc(english)}</option>`).join('')}</select></label>
    <label class="fld"><span>${esc(t('shopName'))}</span><input id="s-name" value="${esc(s.shopName)}" placeholder="Mera Store" autocomplete="organization"></label>
    <label class="fld req"><span>${esc(t('upiId'))} <em>${esc(t('forQr'))}</em></span><input id="s-upi" value="${esc(s.upiId)}" placeholder="shopname@okaxis" autocapitalize="off" autocomplete="off"></label>
    <label class="fld req"><span>${esc(t('homeState'))} <em>${esc(t('forGst'))}</em></span><select id="s-state">${stateOptions(s.homeState, t('chooseState'))}</select></label>
    <label class="fld"><span>${esc(t('gstin'))}</span><input id="s-gstin" value="${esc(s.gstin)}" placeholder="27ABCDE1234F1Z5" maxlength="15" autocapitalize="characters"></label>
    <label class="fld"><span>${esc(t('address'))}</span><input id="s-addr" value="${esc(s.address)}" placeholder="${esc(t('addressPh'))}"></label>
    <label class="fld"><span>${esc(t('phone'))}</span><input id="s-phone" value="${esc(s.phone)}" inputmode="tel"></label>
    <label class="toggle"><input type="checkbox" id="s-speak" ${s.speak ? 'checked' : ''}><span>${esc(t('readBack'))}</span></label>
    <label class="toggle"><input type="checkbox" id="s-sounds" ${s.sounds !== false ? 'checked' : ''}><span>${esc(t('soundsVibration'))}</span></label>
    <div class="ai-status ${aiStatus() === 'on' ? 'on' : ''}">${icon('spark')}<span>${esc(t('aiLabel'))}</span>
      <b>${esc(aiStatus() === 'on' ? t('aiOn') : ['key_not_set', 'sdk_missing'].includes(aiStatus()) ? t('aiKey') : t('aiOff'))}</b></div>
    <p id="s-error" class="form-error" role="alert"></p>
    <button class="btn primary xl" data-act="settings-save">${icon('check')} ${esc(t('save'))}</button>
    <button class="link danger" data-act="reset-demo">${esc(t('resetDemo'))}</button>
  </div>`);
}

function payableSheet() {
  const s = state.sheet;
  const known = [...new Set(allPayables().map((p) => p.name))];
  return sheetWrap(esc(t('payableTitle')), `<div class="form">
    <label class="fld"><span>${esc(t('supplierName'))}</span><input id="pa-name" value="${esc(s.name)}" autocomplete="off" list="pa-list" enterkeyhint="next"></label>
    <datalist id="pa-list">${known.map((n) => `<option value="${esc(n)}">`).join('')}</datalist>
    <label class="fld"><span>${esc(t('amountRs'))}</span><input id="pa-amt" inputmode="decimal" value="${esc(s.amount)}" enterkeyhint="done"></label>
    <p class="muted">${icon('mic')} ${esc(t('payHint'))}</p>
    <div class="btn-row"><button class="btn ghost" data-act="close-sheet">${esc(t('cancel'))}</button><button class="btn primary" data-act="pay-save">${icon('check')} ${esc(t('save'))}</button></div>
  </div>`);
}

function sheet() {
  switch (state.sheet.type) {
    case 'lang': return langSheet();
    case 'settings': return settingsSheet();
    case 'type': return typeSheet();
    case 'payable': return payableSheet();
    default: return fieldSheet();
  }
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
  else {
    state.view = 'home';
    body = state.tab === 'stats' ? viewStats() : state.tab === 'bills' ? viewHistory() : viewHome();
  }
  app.innerHTML = `${topbar()}<main class="main">${body}</main>${dock()}${state.sheet ? sheet() : ''}${state.listen ? listenSheet() : ''}`;
  document.body.classList.toggle('locked', !!(state.sheet || state.listen));
  document.body.classList.toggle('has-bar', (state.view === 'confirm' || state.view === 'edit') && !!state.draft);
  window.scrollTo(0, y);
  lastKey = key;
  const focus = document.getElementById('qe') || document.getElementById('type-box')
    || (state.sheet?.type === 'payable' ? document.getElementById(state.sheet.name ? 'pa-amt' : 'pa-name') : null);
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
  else if (field === 'state') { d.customerState = v; d.stateLocked = true; d.stateFromMemory = false; d.needState = false; }
  else {
    const it = d.items[i];
    if (field === 'name') {
      it.name = v.trim();
      it.hsn = hsnFor(it.name) || it.hsn;
      if (it.rateFromMemory) { it.rate = null; it.rateFromMemory = false; }
    }
    if (field === 'qty') { it.qty = parseNum(v); it.unit = document.getElementById('qe-unit')?.value || it.unit; }
    if (field === 'rate') { it.rate = parseNum(v); it.rateFromMemory = false; }
  }
  applyMemory(d);
  state.sheet = null;
  refreshDraft();
}

function chooseLanguage(code) {
  settings = { ...settings, uiLang: code };
  saveSettings(settings);
  setLang(code);
  state.statsQA = [];
  if (state.say && state.draft) state.say = null;
  state.sheet = null;
  render();
}

function saveSettingsForm() {
  const v = (id) => document.getElementById(id)?.value ?? '';
  const upi = v('s-upi').trim();
  const err = document.getElementById('s-error');
  if (upi && !isValidUpi(upi)) { err.textContent = t('badUpi'); return; }
  settings = {
    ...settings,
    uiLang: v('s-lang') || settings.uiLang || 'en',
    shopName: v('s-name').trim(),
    upiId: upi,
    homeState: v('s-state'),
    gstin: v('s-gstin').trim().toUpperCase(),
    address: v('s-addr').trim(),
    phone: v('s-phone').trim(),
    speak: document.getElementById('s-speak').checked,
    sounds: document.getElementById('s-sounds').checked,
  };
  saveSettings(settings);
  setLang(settings.uiLang);
  if (state.draft && !state.draft.customerState) state.draft.customerState = settings.homeState;
  state.sheet = null;
  toast(t('savedToast'));
  render();
}

// ---------------------------------------------------------------------------
// Events
const ACTIONS = {
  mic: () => (listener.active ? listener.stop() : startListening()),
  tab: (el) => { state.tab = el.dataset.v; state.view = 'home'; render(); },
  settings: () => { state.sheet = { type: 'settings' }; render(); },
  lang: () => { state.sheet = { type: 'lang' }; render(); },
  'pick-lang': (el) => chooseLanguage(el.dataset.v),
  type: () => { if (state.listen) listener.abort(); state.listen = null; openType(); },
  'close-sheet': () => { if (state.sheet?.first) return; state.sheet = null; render(); },
  'listen-stop': () => { if (listener.active) listener.stop(); else { state.listen = null; render(); } },
  'listen-cancel': () => { listener.abort(); state.listen = null; render(); },
  'listen-rerecord': () => { const m = state.listen?.mode; listener.abort(); startListening(m || listenMode()); },
  rerecord: () => { discardDraft(); startListening('order'); },
  discard: () => { discardDraft(); stopSpeaking(); render(); },
  resume: () => { state.view = 'confirm'; render(); },
  replay: () => state.say && say(state.say),
  field: (el) => { state.sheet = { type: 'field', field: el.dataset.field, i: el.dataset.i != null ? +el.dataset.i : null }; render(); },
  'qe-save': saveQuickEdit,
  'pick-customer': (el) => {
    state.draft.customer = el.dataset.name;
    applyMemory(state.draft);
    state.sheet = null;
    refreshDraft();
  },
  gst: (el) => { state.draft.gstRate = Number(el.dataset.v); refreshDraft(); },
  confirm: confirmDraft,
  edit: () => { if (!state.draft.items.length) state.draft.items.push(blankItem()); state.view = 'edit'; render(); },
  'edit-done': () => { state.draft.items = state.draft.items.filter((it) => it.name || it.qty != null || it.rate != null); state.view = 'confirm'; refreshDraft(); },
  'add-item': () => { state.draft.items.push(blankItem()); render(); },
  'del-item': (el) => { state.draft.items.splice(+el.dataset.i, 1); render(); },
  'open-inv': (el) => {
    state.invoice = allInvoices().find((x) => x.id === el.dataset.id);
    state.fromList = true;
    state.scrollBack = window.scrollY;
    state.view = 'done';
    render();
  },
  'back-list': () => {
    state.view = 'home';
    render();
    window.scrollTo(0, state.scrollBack); // land back on the bill you opened
  },
  home: () => { state.view = 'home'; render(); },
  'new-bill': () => { state.view = 'home'; state.tab = 'home'; startListening('order'); },
  'hist-period': (el) => { state.history.period = el.dataset.v; render(); },
  'hist-clear': () => { state.history = { q: '', period: 'all', samples: true, unpaid: false }; render(); },
  'dues-open': () => { state.tab = 'bills'; state.view = 'home'; state.history = { ...state.history, unpaid: true, period: 'all' }; render(); },
  remind: (el) => remindCustomer(el.dataset.name),
  'pay-add': () => { state.sheet = { type: 'payable', name: '', amount: '' }; render(); },
  'pay-save': savePayable,
  'pay-done': (el) => markSupplierPaid(el.dataset.name),
  'mark-paid': () => setInvoicePaid(true),
  'mark-unpaid': () => setInvoicePaid(false),
  'pay-now': () => { state.draft.unpaid = false; render(); },
  'pay-later': () => { state.draft.unpaid = true; render(); },
  'hist-csv': () => {
    const list = filterBills(allInvoices(), state.history, settings);
    if (!list.length) { toast(t('noMatch')); return; }
    const d = new Date();
    const stamp = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    downloadBlob(new Blob([billsCsv(list, settings)], { type: 'text/csv;charset=utf-8' }), `bolbill-bills-${stamp}.csv`);
    toast(t('bills', list.length));
  },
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
    if (!window.confirm(t('resetConfirm'))) return;
    resetDemo();
    mem = null;
    state.sheet = null;
    toast(t('resetToast'));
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
  if (el.id === 'hist-q') { state.history.q = el.value; refreshHistory(); return; }
  if (el.id === 's-gstin') {
    const code = el.value.trim().slice(0, 2);
    const match = STATE_NAMES.find((s) => STATE_CODE[s] === code);
    if (match) document.getElementById('s-state').value = match;
    return;
  }
  if (el.id === 'qe' && document.getElementById('cust-chips')) {
    // filter the recent-customer chips as the name is typed
    const q = el.value.trim().toLowerCase();
    document.querySelectorAll('#cust-chips .chip').forEach((c) => { c.hidden = !!q && !c.dataset.name.toLowerCase().includes(q); });
    return;
  }
  if (!el.dataset.bind || !state.draft) return;
  const key = el.dataset.bind;
  if (el.dataset.i != null) {
    const it = state.draft.items[+el.dataset.i];
    if (key === 'qty' || key === 'rate') it[key] = parseNum(el.value);
    else it[key] = el.value;
    if (key === 'rate') it.rateFromMemory = false;
    if (key === 'name') {
      it.hsn = hsnFor(el.value) || it.hsn;
      const hsnInput = app.querySelector(`[data-bind="hsn"][data-i="${el.dataset.i}"]`);
      if (hsnInput && !hsnInput.value) hsnInput.value = it.hsn;
    }
  } else if (key === 'customerState') {
    state.draft.customerState = el.value;
    state.draft.stateLocked = true;
    state.draft.stateFromMemory = false;
    state.draft.needState = false;
  } else state.draft[key] = el.value;
  draftRev += 1;
  const tot = draftTotals(state.draft);
  const box = document.getElementById('edit-totals');
  if (box) box.outerHTML = totalsHtml(tot, 'edit-totals');
  const bar = document.getElementById('bar-total');
  if (bar) bar.textContent = rs(tot.total);
});

// When a known customer is picked in the edit form, bring in their saved state / mobile.
app.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'hist-samples') { state.history.samples = el.checked; refreshHistory(); return; }
  if (el.id === 'hist-unpaid') { state.history.unpaid = el.checked; refreshHistory(); return; }
  if (state.view !== 'edit' || !state.draft) return;
  if (el.dataset.bind === 'customer' || el.dataset.bind === 'name') {
    const before = JSON.stringify([state.draft.customerState, state.draft.mobile, state.draft.items.map((i) => i.rate)]);
    applyMemory(state.draft);
    if (JSON.stringify([state.draft.customerState, state.draft.mobile, state.draft.items.map((i) => i.rate)]) !== before) render();
  }
});

app.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.target.id === 'qe') { e.preventDefault(); saveQuickEdit(); }
  if (e.key === 'Enter' && e.target.id === 'pa-name') { e.preventDefault(); document.getElementById('pa-amt').focus(); }
  if (e.key === 'Enter' && e.target.id === 'pa-amt') { e.preventDefault(); savePayable(); }
  if (e.key === 'Enter' && e.target.id === 'type-box' && !e.shiftKey) { e.preventDefault(); ACTIONS['type-go'](); }
});
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (state.listen) ACTIONS['listen-cancel']();
  else if (state.sheet) ACTIONS['close-sheet']();
});

render();
checkAI().then(() => { if (state.sheet?.type === 'settings') render(); });
