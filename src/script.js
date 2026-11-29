// script.js — map every Brahmic Indian script onto Devanagari.
//
// Unicode lays out Bengali, Gurmukhi, Gujarati, Odia, Tamil, Telugu, Kannada
// and Malayalam in parallel 128-code-point blocks: the same offset is the same
// letter (क / ক / ਕ / ક / କ / க / క / ಕ / ക). So one subtraction turns any of
// them into Devanagari, and the rest of the parser only needs to handle one script.

// Characters outside the parallel layout, rewritten first.
const PRE = {
  'ৎ': 'ত্', // Bengali khanda ta
  'ൺ': 'ണ്', 'ൻ': 'ന്', 'ർ': 'ര്', 'ൽ': 'ല്', 'ൾ': 'ള്', 'ൿ': 'ക്', // Malayalam chillus
  'ੰ': 'ਂ', // Gurmukhi tippi → bindi (nasal)
  'ੱ': '', // Gurmukhi addak (gemination) — dropped
};
const PRE_RE = new RegExp(`[${Object.keys(PRE).join('')}]`, 'g');

export function toDevanagari(s) {
  let out = '';
  for (const ch of String(s).replace(PRE_RE, (c) => PRE[c])) {
    const cp = ch.codePointAt(0);
    out += cp >= 0x0980 && cp < 0x0d80 ? String.fromCodePoint(0x0900 + ((cp - 0x0980) % 0x80)) : ch;
  }
  return out;
}

export const stripVirama = (w) => w.replace(/्$/, '');

/** Normalise a word the same way for dictionary keys and for lookups. */
export const devKey = (w) => stripVirama(toDevanagari(String(w).normalize('NFC').replace(/[​-‍﻿]/g, '')));
