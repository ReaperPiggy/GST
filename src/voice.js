// voice.js — tap-to-speak with the Web Speech API + Hinglish read-back with speechSynthesis.

const SR = typeof window !== 'undefined' && (window.SpeechRecognition || window.webkitSpeechRecognition);
export const canListen = !!SR;
export const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

export const ERRORS = {
  'no-speech': 'Kuch sunai nahi diya. Dobara boliye.',
  'audio-capture': 'Mic nahi mila. Mic connect karke dobara try karein.',
  'not-allowed': 'Mic ki permission dijiye (browser ke address bar mein 🔒 dabaiye).',
  'service-not-allowed': 'Is browser mein voice band hai. Chrome ya Edge use karein.',
  network: 'Voice ke liye internet chahiye. Connection check karein.',
  'language-not-supported': 'Yeh language browser support nahi karta. Settings mein English (India) chunein.',
};

/** One tap = one utterance. Shows interim text live, returns the final text (+ alternatives). */
export class Listener {
  constructor() {
    this.rec = null;
  }

  get active() {
    return !!this.rec;
  }

  start({ lang = 'hi-IN', onUpdate, onDone, onError }) {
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
      if (this.rec !== rec) return; // aborted / replaced
      this.rec = null;
      const text = finals.join(' ').trim() || interim.trim();
      if (!text && error && error !== 'aborted') { onError?.(error); return; }
      // full-utterance alternatives when the recogniser returned a single segment
      const alts = alternatives.length === 1 ? alternatives[0].map((a) => a.trim()).filter(Boolean) : [text];
      onDone?.(text, alts);
    };
    try {
      rec.start();
    } catch (err) {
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
    if (r) {
      r.onend = null;
      try { r.abort(); } catch { /* ignore */ }
    }
  }
}

// ---------------------------------------------------------------------------
let voices = [];
function loadVoices() {
  voices = canSpeak ? window.speechSynthesis.getVoices() : [];
}
if (canSpeak) {
  loadVoices();
  window.speechSynthesis.addEventListener?.('voiceschanged', loadVoices);
}
const byLang = (prefix) => voices.find((v) => v.lang.replace('_', '-').toLowerCase().startsWith(prefix));

/**
 * Speak a short Hinglish line. With a Hindi voice we speak the Devanagari
 * version (sounds natural); otherwise the Roman version with an Indian English voice.
 */
export function speak(roman, hindi, { onEnd } = {}) {
  if (!canSpeak) { onEnd?.(); return; }
  if (!voices.length) loadVoices();
  window.speechSynthesis.cancel();
  const hi = byLang('hi');
  const en = byLang('en-in');
  const u = new SpeechSynthesisUtterance(hi && hindi ? hindi : roman);
  u.voice = hi || en || null;
  u.lang = hi ? 'hi-IN' : 'en-IN';
  u.rate = 1;
  u.onend = () => onEnd?.();
  u.onerror = () => onEnd?.();
  window.speechSynthesis.speak(u);
}

export function stopSpeaking() {
  if (canSpeak) window.speechSynthesis.cancel();
}
