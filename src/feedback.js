// feedback.js — short tones + vibration so a shopkeeper at a noisy counter
// knows, without looking, when the mic starts, stops and a bill is saved.
// Tones are synthesised with Web Audio (no sound files to download).

let ctx = null;
function audio() {
  if (typeof window === 'undefined') return null;
  if (!ctx) {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    ctx = new AC();
  }
  if (ctx.state === 'suspended') ctx.resume().catch(() => {});
  return ctx;
}

// [frequency Hz, start s, duration s]
const TONES = {
  start: [[660, 0, 0.09], [880, 0.09, 0.12]], // rising: "listening"
  stop: [[880, 0, 0.09], [587, 0.09, 0.13]], // falling: "got it"
  success: [[784, 0, 0.1], [988, 0.1, 0.1], [1319, 0.2, 0.2]], // bill saved
  error: [[330, 0, 0.13], [247, 0.13, 0.2]],
};
const BUZZ = { start: 25, stop: [15, 40, 15], success: [30, 50, 30, 50, 70], error: [90, 60, 90] };

/** Play a feedback cue: 'start' | 'stop' | 'success' | 'error'. */
export function cue(kind, enabled = true) {
  if (!enabled || !TONES[kind]) return;
  // Browsers only allow vibration after a real tap on the page.
  if (navigator.userActivation?.hasBeenActive !== false) {
    try { navigator.vibrate?.(BUZZ[kind]); } catch { /* not supported (e.g. iOS) */ }
  }
  const ac = audio();
  if (!ac) return;
  const t0 = ac.currentTime + 0.01;
  for (const [freq, at, dur] of TONES[kind]) {
    const osc = ac.createOscillator();
    const gain = ac.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, t0 + at);
    gain.gain.exponentialRampToValueAtTime(0.2, t0 + at + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + at + dur);
    osc.connect(gain).connect(ac.destination);
    osc.start(t0 + at);
    osc.stop(t0 + at + dur + 0.03);
  }
}
