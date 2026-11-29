// pdf.js — a tiny PDF 1.4 writer (text, lines, rectangles) using the built-in
// Helvetica fonts, so nothing has to be embedded. Coordinates are in points
// with the origin at the TOP-left, which is easier for laying out an invoice.

import { translit } from './nlp.js';

// Glyph widths (1/1000 em) for ASCII 32..126 — from the standard Helvetica AFM files.
const REG = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278,
  500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556,
  500, 722, 500, 500, 500, 334, 260, 334, 584];
const BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556,
  556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278,
  556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
  333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611,
  556, 778, 556, 556, 500, 389, 280, 389, 584];

/** Standard PDF fonts only cover Latin text: make any string safe for them. */
export function pdfSafe(str) {
  return String(str ?? '')
    .replace(/₹\s?/g, 'Rs. ')
    .replace(/[ऀ-ॿ]+/g, (w) => translit(w))
    .replace(/[–—]/g, '-')
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[×]/g, 'x')
    .replace(/[•·]/g, '-')
    .replace(/[^\x20-\x7E]/g, '');
}

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
const f = (n) => String(Math.round(n * 100) / 100);
function rgb(hex) {
  const h = hex.replace('#', '');
  return [0, 2, 4].map((i) => f(parseInt(h.slice(i, i + 2), 16) / 255)).join(' ');
}

export class PdfDoc {
  constructor({ title = 'Document', width = 595.28, height = 841.89 } = {}) {
    this.W = width;
    this.H = height;
    this.title = title;
    this.pages = [];
    this.addPage();
  }

  addPage() {
    this.ops = [];
    this.pages.push(this.ops);
  }

  width(str, size = 10, bold = false) {
    const table = bold ? BOLD : REG;
    let w = 0;
    for (const ch of pdfSafe(str)) w += table[ch.charCodeAt(0) - 32] ?? 556;
    return (w * size) / 1000;
  }

  /** Cut text with "..." so it fits into maxW points. */
  fit(str, maxW, size = 10, bold = false) {
    let s = pdfSafe(str);
    if (this.width(s, size, bold) <= maxW) return s;
    while (s.length > 1 && this.width(`${s}...`, size, bold) > maxW) s = s.slice(0, -1);
    return `${s.trimEnd()}...`;
  }

  /** Greedy word-wrap into lines no wider than maxW. */
  wrap(str, maxW, size = 10, bold = false) {
    const lines = [];
    let line = '';
    for (const word of pdfSafe(str).split(/\s+/)) {
      const next = line ? `${line} ${word}` : word;
      if (this.width(next, size, bold) > maxW && line) { lines.push(line); line = word; } else line = next;
    }
    if (line) lines.push(line);
    return lines;
  }

  text(str, x, y, { size = 10, bold = false, color = '#111111', align = 'left' } = {}) {
    const s = pdfSafe(str);
    const w = this.width(s, size, bold);
    const tx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
    this.ops.push(`BT /${bold ? 'F2' : 'F1'} ${f(size)} Tf ${rgb(color)} rg ${f(tx)} ${f(this.H - y)} Td (${esc(s)}) Tj ET`);
    return w;
  }

  rect(x, y, w, h, { fill, stroke, lw = 0.75 } = {}) {
    const box = `${f(x)} ${f(this.H - y - h)} ${f(w)} ${f(h)} re`;
    if (fill) this.ops.push(`${rgb(fill)} rg ${box} f`);
    if (stroke) this.ops.push(`${f(lw)} w ${rgb(stroke)} RG ${box} S`);
  }

  line(x1, y1, x2, y2, { color = '#000000', lw = 0.75 } = {}) {
    this.ops.push(`${f(lw)} w ${rgb(color)} RG ${f(x1)} ${f(this.H - y1)} m ${f(x2)} ${f(this.H - y2)} l S`);
  }

  /** Serialise to PDF bytes. All content is ASCII, so string length = byte length. */
  toBytes() {
    const objs = [];
    const add = (s) => { objs.push(s); return objs.length; };
    const catalog = add('');
    const pages = add('');
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = this.pages.map((ops) => {
      const content = ops.join('\n');
      const c = add(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`);
      const p = add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${f(this.W)} ${f(this.H)}] `
        + `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${c} 0 R >>`);
      return `${p} 0 R`;
    });
    objs[catalog - 1] = `<< /Type /Catalog /Pages ${pages} 0 R >>`;
    objs[pages - 1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`;
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    const stamp = `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
    const info = add(`<< /Title (${esc(pdfSafe(this.title))}) /Producer (BolBill) /CreationDate (D:${stamp}) >>`);

    let out = '%PDF-1.4\n';
    const offsets = objs.map((o, i) => {
      const at = out.length;
      out += `${i + 1} 0 obj\n${o}\nendobj\n`;
      return at;
    });
    const xref = out.length;
    out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
    offsets.forEach((o) => { out += `${String(o).padStart(10, '0')} 00000 n \n`; });
    out += `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    const bytes = new Uint8Array(out.length);
    for (let i = 0; i < out.length; i++) bytes[i] = out.charCodeAt(i) & 0xff;
    return bytes;
  }

  toBlob() {
    return new Blob([this.toBytes()], { type: 'application/pdf' });
  }
}
