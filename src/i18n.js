// i18n.js — language list, current language, and t() lookup.
// UI text lives in locales.js. The shopkeeper picks a language on first
// launch; it drives the UI, speech recognition and the assistant's voice.

import { LOCALES } from './locales.js';

// [code, native name, English name, speech-recognition tag]
export const LANGS = [
  ['en', 'English', 'English', 'en-IN'],
  ['hi', 'हिन्दी', 'Hindi', 'hi-IN'],
  ['bn', 'বাংলা', 'Bengali', 'bn-IN'],
  ['mr', 'मराठी', 'Marathi', 'mr-IN'],
  ['gu', 'ગુજરાતી', 'Gujarati', 'gu-IN'],
  ['pa', 'ਪੰਜਾਬੀ', 'Punjabi', 'pa-Guru-IN'],
  ['ta', 'தமிழ்', 'Tamil', 'ta-IN'],
  ['te', 'తెలుగు', 'Telugu', 'te-IN'],
  ['kn', 'ಕನ್ನಡ', 'Kannada', 'kn-IN'],
  ['ml', 'മലയാളം', 'Malayalam', 'ml-IN'],
  ['or', 'ଓଡ଼ିଆ', 'Odia', 'or-IN'],
];
export const LANG_CODES = LANGS.map((l) => l[0]);
export const recognitionTag = (code) => (LANGS.find((l) => l[0] === code) || LANGS[0])[3];
export const nativeName = (code) => (LANGS.find((l) => l[0] === code) || LANGS[0])[1];

let lang = 'en';
export function setLang(code) {
  lang = LANG_CODES.includes(code) ? code : 'en';
  if (typeof document !== 'undefined') document.documentElement.lang = `${lang}-IN`;
}
export const getLang = () => lang;

const pick = (obj, key) => key.split('.').reduce((o, k) => (o == null ? o : o[k]), obj);

/** Look a key up in a given language (falls back to English). Function entries are called with args. */
export function tIn(code, key, ...args) {
  const v = pick(LOCALES[code], key) ?? pick(LOCALES.en, key);
  return typeof v === 'function' ? v(...args) : v;
}
export const t = (key, ...args) => tIn(lang, key, ...args);

/**
 * Build a spoken line in the current language plus an English copy
 * (spoken instead when the device has no voice for the chosen language).
 */
export function line(build) {
  return { text: build((k, ...a) => tIn(lang, k, ...a)), en: build((k, ...a) => tIn('en', k, ...a)) };
}
