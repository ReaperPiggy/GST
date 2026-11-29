// nlp.js — turns a raw Hinglish / Hindi utterance into a clean token stream.
//
//   "शर्मा ट्रेडर्स को पचास पाइप, साढ़े तीन सौ रुपये each, 18% GST"
//     → [w:sharma] [w:traders] [KO] [num:50] [w:pipe] [sep] [num:350] [RS] [EACH] [sep] [num:18] [PCT] [GST]

import {
  NUM_WORDS, MULTIPLIERS, FRACTIONS, KEYWORDS, UNITS, SIZE_WORDS, FILLERS, DEV_WORDS, PHRASES, SUFFIXES,
} from './lexicon.js';
import { toDevanagari, stripVirama } from './script.js';

const DEVANAGARI = /[ऀ-ॿ]/;

// ---------------------------------------------------------------------------
// Devanagari → Roman transliteration with schwa deletion ("कमल" → "kamal",
// "सरकार" → "sarkar", "शर्मा" → "sharma").
const CONS = {
  'क': 'k', 'ख': 'kh', 'ग': 'g', 'घ': 'gh', 'ङ': 'n', 'च': 'ch', 'छ': 'chh', 'ज': 'j', 'झ': 'jh', 'ञ': 'n',
  'ट': 't', 'ठ': 'th', 'ड': 'd', 'ढ': 'dh', 'ण': 'n', 'त': 't', 'थ': 'th', 'द': 'd', 'ध': 'dh', 'न': 'n',
  'प': 'p', 'फ': 'ph', 'ब': 'b', 'भ': 'bh', 'म': 'm', 'य': 'y', 'र': 'r', 'ल': 'l', 'व': 'v', 'श': 'sh',
  'ष': 'sh', 'स': 's', 'ह': 'h', 'ळ': 'l',
  // letters that come from Tamil / Malayalam via script.js
  'ऩ': 'n', 'ऱ': 'r', 'ऴ': 'l',
};
const NUKTA_CONS = { 'क': 'q', 'ख': 'kh', 'ग': 'g', 'ज': 'z', 'ड': 'r', 'ढ': 'rh', 'फ': 'f', 'य': 'y' };
const VOWELS = {
  'अ': 'a', 'आ': 'a', 'इ': 'i', 'ई': 'ee', 'उ': 'u', 'ऊ': 'oo', 'ऋ': 'ri', 'ए': 'e', 'ऐ': 'ai', 'ओ': 'o',
  'औ': 'au', 'ऑ': 'o', 'ऍ': 'e', 'ऎ': 'e', 'ऒ': 'o',
};
const MATRAS = {
  'ा': 'a', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri',
  'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', 'ॅ': 'e',
  'ॆ': 'e', 'ॊ': 'o', // short e / o (South Indian scripts)
};
const VIRAMA = '्';
const NUKTA = '़';
const NASAL = new Set(['ं', 'ँ']);
const VISARGA = 'ः';

export function translit(word) {
  const w = word.normalize('NFC');
  const units = [];
  for (let i = 0; i < w.length; i++) {
    const ch = w[i];
    const last = units[units.length - 1];
    if (CONS[ch]) {
      let c = CONS[ch];
      if (w[i + 1] === NUKTA) { c = NUKTA_CONS[ch] || c; i++; }
      units.push({ c, v: null });
    } else if (VOWELS[ch]) {
      units.push({ c: '', v: VOWELS[ch] });
    } else if (MATRAS[ch] && last && last.v === null) {
      last.v = MATRAS[ch];
    } else if (ch === VIRAMA && last) {
      last.v = '';
    } else if (NASAL.has(ch) && last) {
      last.nasal = true;
    } else if (ch === VISARGA && last) {
      last.h = true;
    } else if (ch !== NUKTA && !MATRAS[ch]) {
      units.push({ c: ch, v: '' });
    }
  }
  // Schwa deletion, right to left: drop the inherent "a" at the end of a word,
  // and in the middle when it sits between a vowel and a consonant+vowel.
  const n = units.length;
  const voiced = (u) => u && u.v !== '' && !u.del;
  for (let i = n - 1; i >= 0; i--) {
    const u = units[i];
    if (u.v !== null || u.nasal) continue;
    if (i === n - 1) {
      const prev = units[i - 1];
      const keepCluster = prev && prev.v === '' && /^(r|y|v)$/.test(u.c); // मित्र → mitra
      if (n > 1 && !keepCluster) u.del = true;
      continue;
    }
    if (i > 0 && voiced(units[i - 1]) && units[i + 1].c && voiced(units[i + 1])) u.del = true;
  }
  let out = '';
  units.forEach((u, i) => {
    out += u.c;
    out += u.v === null ? (u.del ? '' : 'a') : u.v;
    if (u.nasal) out += /^[pbm]/.test(units[i + 1]?.c || '') ? 'm' : 'n';
    if (u.h) out += 'h';
  });
  return out.replace(/ee$/, 'i').replace(/oo$/, 'u').replace(/[^\x20-\x7E]/g, '');
}

const lookup = (w) => DEV_WORDS.get(w) ?? DEV_WORDS.get(stripVirama(w));

// ---------------------------------------------------------------------------
// Step 1: raw text → lower-case Roman words. `lang` enables that language's
// case-ending handling ("ஷர்மா டிரேடர்ஸுக்கு 50 …" → "sharma traders ko 50 …").
function toWords(text, lang) {
  let s = toDevanagari(String(text || '').normalize('NFC').replace(/[​-‍﻿]/g, ''));
  s = s.replace(/[०-९]/g, (d) => String(d.charCodeAt(0) - 0x966));
  s = s.replace(/(\d)[,，](?=\d)/g, '$1'); // 21,240 → 21240
  s = s.replace(/₹\s*/g, ' rs ').replace(/\/-/g, ' rs ');
  s = s.replace(/%/g, ' percent ').replace(/@/g, ' at ').replace(/&/g, ' and ');
  s = s.replace(/(\d)\.(\d)/g, '$1\u0001$2');
  s = s.replace(/['’‘`]/g, '');
  s = s.replace(/[.,!?;:।॥|"“”()[\]{}]/g, ' , ');
  s = s.replace(/[-_/\\*+=#~]/g, ' ');
  s = s.replace(/\u0001/g, '.');
  s = s.replace(/(\d)([a-zA-Zऀ-ॿ])/g, '$1 $2').replace(/([a-zA-Zऀ-ॿ])(\d)/g, '$1 $2');
  s = s.toLowerCase();
  const raws = s.split(/\s+/).filter(Boolean);
  const suffixes = SUFFIXES[lang] || [];
  const out = [];
  raws.forEach((raw, idx) => {
    if (!DEVANAGARI.test(raw)) { out.push(raw); return; }
    let w = raw;
    let marker = false;
    const next = raws.slice(idx + 1).find((r) => r !== ',');
    if (suffixes.length && next && /^\d/.test(next) && lookup(w) == null) {
      const suf = suffixes.find((x) => w.length > x.length + 1 && w.endsWith(x));
      if (suf) { w = w.slice(0, -suf.length); marker = true; }
    }
    const mapped = lookup(w) ?? translit(w);
    out.push(...mapped.split(' ').filter(Boolean));
    if (marker) out.push('ko');
  });
  return out;
}

// Step 2: multi-word phrase rewriting ("kar do" → nothing, "har ek" → each…).
const PHRASE_LIST = PHRASES.map(([from, to]) => [
  from.split(' '),
  to.startsWith('__') ? [to] : to.split(' ').filter(Boolean),
]);
function applyPhrases(list) {
  const out = [];
  for (let i = 0; i < list.length;) {
    const hit = PHRASE_LIST.find(([pat]) => pat.every((p, k) => list[i + k] === p));
    if (hit) { out.push(...hit[1]); i += hit[0].length; } else { out.push(list[i]); i++; }
  }
  return out;
}

// Step 3: classify each word.
function classify(list) {
  const toks = [];
  list.forEach((w, i) => {
    const prev = toks[toks.length - 1];
    if (w === ',') { toks.push({ k: 'sep' }); return; }
    if (w.startsWith('__state:')) { toks.push({ k: 'state', v: w.slice(8) }); return; }
    if (w.startsWith('__')) { toks.push({ k: 'flag', v: w.slice(2) }); return; }
    if (/^\d+(\.\d+)?$/.test(w)) { toks.push({ k: 'unit#', v: parseFloat(w), digit: true }); return; }
    // "do" at the very end is the verb ("kar do"), not the number 2
    if (w === 'do' && i === list.length - 1) { toks.push({ k: 'w', v: w, f: true }); return; }
    // "so" is 100 only right after a number ("teen so")
    if (w === 'so') {
      toks.push(prev && /^(unit#|mult)$/.test(prev.k) ? { k: 'mult', v: 100 } : { k: 'w', v: w, f: true });
      return;
    }
    if (NUM_WORDS.has(w)) { toks.push({ k: 'unit#', v: NUM_WORDS.get(w), word: true, tens: NUM_WORDS.get(w) % 10 === 0 }); return; }
    if (MULTIPLIERS.has(w)) { toks.push({ k: 'mult', v: MULTIPLIERS.get(w) }); return; }
    if (FRACTIONS.has(w)) { toks.push({ k: 'frac', v: FRACTIONS.get(w) }); return; }
    if (KEYWORDS.has(w)) { toks.push({ k: 'kw', v: KEYWORDS.get(w), w }); return; }
    if (UNITS.has(w)) { toks.push({ k: 'unit', v: UNITS.get(w), w }); return; }
    if (SIZE_WORDS.has(w)) { toks.push({ k: 'size', v: w }); return; }
    toks.push({ k: 'w', v: w, f: FILLERS.has(w) });
  });
  return toks;
}

// Step 4: join number words into values.
//   "teen sau pachaas" → 350, "saade teen sau" → 350, "21 hazaar 240" → 21240,
//   "dedh sau" → 150, but "50 360" stays two numbers.
function assembleNumbers(toks) {
  const out = [];
  let i = 0;
  while (i < toks.length) {
    const t = toks[i];
    if (!/^(unit#|mult|frac)$/.test(t.k)) { out.push(t); i++; continue; }
    let total = 0; let current = 0; let have = false; let frac = 0; let prev = null; let lastMul = Infinity;
    let j = i;
    for (; j < toks.length; j++) {
      const u = toks[j];
      if (u.k === 'frac') {
        if (have && prev !== 'mult') break;
        frac = u.v; prev = 'frac';
      } else if (u.k === 'unit#') {
        if (prev === 'unit') {
          // English "twenty five"
          const p = toks[j - 1];
          if (p.word && u.word && p.tens && current >= 20 && current < 100 && u.v < 10) { current += u.v; continue; }
          break;
        }
        if (prev === 'mult' && u.v >= lastMul) break;
        let v = u.v;
        if (frac) {
          if (u.digit && v >= 100 && v < 1000 && v % 100 === 0) {
            // "saade 300" → 350
            current += (v / 100 + frac) * 100; frac = 0; have = true; prev = 'mult'; lastMul = 100; continue;
          }
          v += frac; frac = 0;
        }
        current += v; have = true; prev = 'unit';
      } else if (u.k === 'mult') {
        if (prev === 'mult' && u.v >= lastMul) break;
        const base = current || (frac ? 1 + frac : 1);
        frac = 0;
        if (u.v === 100) current = base * 100;
        else { total += base * u.v; current = 0; }
        lastMul = u.v; have = true; prev = 'mult';
      } else break;
    }
    if (have) out.push({ k: 'num', v: Math.round((total + current) * 100) / 100 });
    i = j > i ? j : i + 1;
  }
  return out;
}

// Step 5: sizes ("4 inch" is part of the item name, not a quantity).
function attachSizes(toks) {
  const out = [];
  toks.forEach((t) => {
    const prev = out[out.length - 1];
    if (t.k === 'size' && prev && prev.k === 'num') {
      out[out.length - 1] = { k: 'w', v: `${prev.v}inch`, f: false };
    } else if (t.k !== 'size') out.push(t);
  });
  return out;
}

export function analyze(text, lang = '') {
  const list = applyPhrases(toWords(text, lang));
  const toks = attachSizes(assembleNumbers(classify(list)));
  const flags = new Set(toks.filter((t) => t.k === 'flag').map((t) => t.v));
  return { toks, flags, words: list };
}

export const isKw = (t, ...names) => !!t && t.k === 'kw' && names.includes(t.v);
