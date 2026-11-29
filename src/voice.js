// voice.js — tap-to-speak (Web Speech API) and the female voice assistant (speechSynthesis).

const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const canListen = !!SR;
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

/** One tap = one utterance. Shows interim text live, returns the final text (+ alternatives). */
export class Listener {
  constructor() {
    this.rec = null;
  }

  get active() {
    return !!this.rec;
  }

  start({ lang = 'hi-IN', onUpdate, onDone, onError, onLevel }) {
    this.abort();
    const rec = new SR();
    this.rec = rec;
    rec.lang = lang;
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 3;
    let finals = [];
    let interim = '';
    let alternatives = [];
    let error = null;
    const stopLevel = onLevel ? this.meter(rec, onLevel) : () => {};
    this.levelStop = stopLevel;

    rec.onresult = (e) => {
      finals = [];
      interim = '';
      alternatives = [];
      for (let i = 0; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) {
          finals.push(r[0].transcript);
          alternatives.push(Array.from(r, (a) => a.transcript));
        } else interim += r[0].transcript;
      }
      onUpdate?.(finals.join(' ').trim(), interim.trim());
    };
    rec.onerror = (e) => { error = e.error; };
    rec.onend = () => {
      stopLevel();
      if (this.rec !== rec) return; // aborted / replaced
      this.rec = null;
      const text = finals.join(' ').trim() || interim.trim();
      if (!text && error && error !== 'aborted') { onError?.(error); return; }
      const alts = alternatives.length === 1 ? alternatives[0].map((a) => a.trim()).filter(Boolean) : [text];
      onDone?.(text, alts);
    };
    try {
      rec.start();
    } catch {
      stopLevel();
      this.rec = null;
      onError?.('not-allowed');
    }
  }

  /** Stop listening and process what was heard so far. */
  stop() {
    try { this.rec?.stop(); } catch { /* ignore */ }
  }

  /** Throw away the current recording. */
  abort() {
    const r = this.rec;
    this.rec = null;
    this.levelStop?.();
    this.levelStop = null;
    if (r) {
      r.onend = null;
      try { r.abort(); } catch { /* ignore */ }
    }
  }

  /**
   * Live input level 0..1 for the on-screen meter (~60 fps).
   * Desktop: real microphone loudness via Web Audio. Phones: Android/iOS won't
   * share the mic with speech recognition, so the meter follows the
   * recogniser's own sound/speech events instead. Returns a stop function.
   */
  meter(rec, onLevel) {
    let heard = false;
    rec.onsoundstart = () => { heard = true; };
    rec.onspeechstart = () => { heard = true; };
    rec.onsoundend = () => { heard = false; };
    rec.onspeechend = () => { heard = false; };
    let analyser = null;
    let buf = null;
    let raf = 0;
    const cleanups = [];
    const tick = () => {
      let level;
      if (analyser) {
        analyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) { const x = (buf[i] - 128) / 128; sum += x * x; }
        level = Math.min(1, Math.sqrt(sum / buf.length) * 5);
      } else {
        level = heard ? 0.35 + Math.random() * 0.55 : 0.03 + Math.random() * 0.04;
      }
      onLevel(level);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    const mobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
    if (!mobile && navigator.mediaDevices?.getUserMedia) {
      navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
        if (this.rec !== rec) { stream.getTracks().forEach((t) => t.stop()); return; }
        const AC = window.AudioContext || window.webkitAudioContext;
        const ac = new AC();
        analyser = ac.createAnalyser();
        analyser.fftSize = 512;
        buf = new Uint8Array(analyser.fftSize);
        ac.createMediaStreamSource(stream).connect(analyser);
        cleanups.push(() => { stream.getTracks().forEach((t) => t.stop()); ac.close().catch(() => {}); });
      }).catch(() => { /* fall back to event-driven meter */ });
    }
    return () => {
      cancelAnimationFrame(raf);
      cleanups.splice(0).forEach((fn) => fn());
      onLevel(0);
    };
  }
}

// ---------------------------------------------------------------------------
// The assistant always speaks with a FEMALE voice in the app language.
// Browsers don't expose a voice's gender, so we rank by known voice names:
// Edge "Swara/Neerja/Pallavi… (Natural)", Chrome "Google हिन्दी", Apple "Lekha/Veena"…
let voices = [];
const voiceListeners = new Set();
function loadVoices() {
  voices = canSpeak ? window.speechSynthesis.getVoices() : [];
  voiceListeners.forEach((fn) => fn(voices));
}
if (canSpeak) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}

const FEMALE = /female|swara|kalpana|lekha|veena|neerja|heera|tanishaa|aarohi|dhwani|pallavi|shruti|sapna|sobhana|subhasini|vaani|vani|yashica|ananya|aditi|raveena|kajal|piya|geeta|soumya|sangeeta|zira|samantha|karen|moira|tessa|fiona|victoria|susan|hazel|catherine|serena|google हिन्दी|google us english|sneha|isha|priya/i;
const MALE = /\bmale\b|hemant|madhur|prabhat|ravi\b|rishi|bashkar|manohar|niranjan|valluvar|mohan|gagan|midhun|sukant|ojas|salman|priyom|david|mark|george|daniel|alex\b|fred|arthur|aaron|guy|james|ryan|thomas/i;
const NATURAL = /natural|neural|online|premium|enhanced|siri|wavenet|google/i;
const ROBOTIC = /hemant|kalpana|heera|ravi\b|espeak|zira|david|mark|desktop/i;
const langOf = (v) => String(v.lang || '').replace('_', '-').toLowerCase();

/** Higher = better: right language, female, natural (neural/online) over old robotic voices. */
export function scoreVoice(v, lang) {
  const l = langOf(v);
  if (l.split('-')[0] !== lang) return -1000;
  let s = 100;
  if (l.endsWith('-in')) s += 10;
  if (FEMALE.test(v.name)) s += 50;
  if (MALE.test(v.name)) s -= 80;
  if (NATURAL.test(v.name)) s += 30;
  if (ROBOTIC.test(v.name)) s -= 30;
  if (v.localService === false) s += 10;
  return s;
}

/** Best female voice for a language code ('hi', 'ta', 'en', …), or null if the device has none. */
export function pickVoice(list, lang) {
  let best = null;
  let bestScore = -1;
  for (const v of list) {
    const s = scoreVoice(v, lang);
    if (s > bestScore) { best = v; bestScore = s; }
  }
  return bestScore > 0 ? best : null;
}

export const hasVoiceFor = (lang) => !!pickVoice(voices, lang);

let speakToken = 0;

/**
 * Speak a line { text, en } in `lang`. If the device has no voice for that
 * language, the English copy is spoken with a female English voice instead.
 * One utterance per sentence gives natural pauses.
 */
export function speak(line, { lang = 'en', onStart, onEnd } = {}) {
  if (!canSpeak) { onEnd?.(); return; }
  const token = ++speakToken;
  const run = () => {
    if (token !== speakToken) return;
    const synth = window.speechSynthesis;
    synth.cancel();
    let v = pickVoice(voices, lang);
    let text = line.text;
    if (!v && lang !== 'en') { v = pickVoice(voices, 'en'); text = line.en || line.text; }
    const parts = (text.match(/[^.?!।॥]+[.?!।॥]*/g) || [text]).map((p) => p.trim()).filter(Boolean);
    const natural = !!v && NATURAL.test(v.name) && !ROBOTIC.test(v.name);
    let started = false;
    parts.forEach((part, i) => {
      const u = new SpeechSynthesisUtterance(part);
      if (v) { u.voice = v; u.lang = v.lang; } else u.lang = `${lang}-IN`;
      u.rate = natural ? 1.02 : 0.95;
      u.pitch = natural ? 1.05 : 1.15; // a touch higher keeps fallback voices sounding female
      u.onstart = () => {
        if (!started && token === speakToken) { started = true; onStart?.(); }
      };
      if (i === parts.length - 1) {
        u.onend = () => token === speakToken && onEnd?.();
        u.onerror = () => token === speakToken && onEnd?.();
      }
      synth.speak(u);
    });
  };
  // Chrome loads its voice list asynchronously — wait briefly so the first line uses the right voice.
  if (voices.length) run();
  else {
    loadVoices();
    if (voices.length) run();
    else {
      const once = () => { voiceListeners.delete(once); run(); };
      voiceListeners.add(once);
      setTimeout(() => { if (voiceListeners.delete(once)) run(); }, 700);
    }
  }
}

export function stopSpeaking() {
  speakToken++;
  if (canSpeak) window.speechSynthesis.cancel();
}
