/* Generates demo/demo-score.pdf — a small, clearly-labelled fake score used to
 * demonstrate the playhead, annotations and transport without needing IMSLP.
 *
 * Run:  node tools/make-demo-score.mjs
 *
 * It writes a plain, uncompressed PDF by hand (no dependencies) with vector
 * staves, barlines, noteheads and a watermark.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'demo', 'demo-score.pdf');

const PAGE_W = 595.28;
const PAGE_H = 841.89;
const MARGIN_X = 58;
const STAFF_LEFT = 118;
const STAFF_RIGHT = PAGE_W - 58;
const STAFF_GAP = 7;
const STAFF_HEIGHT = STAFF_GAP * 4;

const num = (value) => Number(value).toFixed(2);
const escape = (text) => String(text).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

class Canvas {
  constructor() {
    this.ops = [];
  }

  line(x1, y1, x2, y2, width = 0.6) {
    this.ops.push(`${num(width)} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`);
  }

  strokeRect(x, y, w, h, width = 0.6) {
    this.ops.push(`${num(width)} w ${num(x)} ${num(y)} ${num(w)} ${num(h)} re S`);
  }

  fillRect(x, y, w, h) {
    this.ops.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`);
  }

  /** Filled ellipse built from four Bézier arcs. */
  ellipse(cx, cy, rx, ry) {
    const k = 0.5523;
    this.ops.push(
      `${num(cx + rx)} ${num(cy)} m`,
      `${num(cx + rx)} ${num(cy + ry * k)} ${num(cx + rx * k)} ${num(cy + ry)} ${num(cx)} ${num(cy + ry)} c`,
      `${num(cx - rx * k)} ${num(cy + ry)} ${num(cx - rx)} ${num(cy + ry * k)} ${num(cx - rx)} ${num(cy)} c`,
      `${num(cx - rx)} ${num(cy - ry * k)} ${num(cx - rx * k)} ${num(cy - ry)} ${num(cx)} ${num(cy - ry)} c`,
      `${num(cx + rx * k)} ${num(cy - ry)} ${num(cx + rx)} ${num(cy - ry * k)} ${num(cx + rx)} ${num(cy)} c`,
      'f',
    );
  }

  text(x, y, size, font, value, gray = 0) {
    this.ops.push(
      `q ${num(gray)} g BT /${font} ${num(size)} Tf ${num(x)} ${num(y)} Td (${escape(value)}) Tj ET Q`,
    );
  }

  /** Centred, rotated watermark. */
  watermark(value, gray = 0.93) {
    this.ops.push(
      `q ${num(gray)} g BT /F1 46 Tf 0.7071 0.7071 -0.7071 0.7071 118 250 Tm (${escape(value)}) Tj ET Q`,
    );
  }

  toString() {
    return this.ops.join('\n');
  }
}

/* ------------------------------ Music layout ------------------------------ */

// Diatonic steps above the bottom staff line (0 = bottom line, each unit 3.5pt).
const MOTIFS = [
  [2, 2, 2, 0, 2, 2, 2, 0, 3, 3, 3, 1, 3, 3, 3, 1],
  [2, 2, 2, 0, 1, 1, 1, -2, 0, 0, 0, -1, 2, 2, 2, 0],
  [4, 4, 4, 2, 4, 4, 4, 2, 5, 5, 5, 3, 5, 5, 5, 3],
  [2, 0, -1, -3, 2, 0, -1, -3, 1, -1, -2, -4, 0, -2, -3, -5],
];

const LABELS = ['Vln. I', 'Vln. II', 'Viola', 'Vc. / Cb.'];

function drawSystem(canvas, topY, label, notes, bars = 4) {
  const bottom = topY - STAFF_HEIGHT;
  const x0 = STAFF_LEFT;
  const width = STAFF_RIGHT - x0;

  // Staff lines
  for (let line = 0; line < 5; line += 1) {
    const y = bottom + line * STAFF_GAP;
    canvas.line(x0, y, STAFF_RIGHT, y, 0.55);
  }

  // Left bracket + instrument label
  canvas.line(x0 - 7, bottom, x0 - 7, bottom + STAFF_HEIGHT, 1.1);
  canvas.line(x0 - 7, bottom, x0 + 2, bottom, 0.9);
  canvas.line(x0 - 7, bottom + STAFF_HEIGHT, x0 + 2, bottom + STAFF_HEIGHT, 0.9);
  canvas.text(x0 - 12 - label.length * 4.1, bottom + 10, 7.5, 'F2', label, 0.35);

  // Barlines
  for (let bar = 0; bar <= bars; bar += 1) {
    const x = x0 + (width / bars) * bar;
    canvas.line(x, bottom, x, bottom + STAFF_HEIGHT, bar === bars ? 1.2 : 0.7);
    if (bar === bars) canvas.line(x - 3.2, bottom, x - 3.2, bottom + STAFF_HEIGHT, 0.7);
  }

  // Notes: four per bar, stems alternating up/down per system.
  const perBar = 4;
  const stepX = width / bars / perBar;
  notes.forEach((step, index) => {
    const bar = Math.floor(index / perBar);
    const inBar = index % perBar;
    const x = x0 + bar * (width / bars) + stepX * (inBar + 0.6);
    const y = bottom + step * 3.5;
    canvas.ellipse(x, y, 4.1, 2.9);
    const stemUp = step < 5;
    canvas.line(x + (stemUp ? 3.6 : -3.6), y, x + (stemUp ? 3.6 : -3.6), y + (stemUp ? 22 : -22), 0.8);
  });
}

function buildPage(pageIndex, totalPages) {
  const canvas = new Canvas();

  canvas.text(MARGIN_X, PAGE_H - 58, 14, 'F1', 'Symphony No. 5 in C minor, Op. 67', 0.08);
  canvas.text(MARGIN_X, PAGE_H - 76, 9, 'F2', 'I. Allegro con brio', 0.3);
  canvas.text(PAGE_W - MARGIN_X - 96, PAGE_H - 58, 8.5, 'F1', 'L. van Beethoven', 0.25);
  canvas.line(MARGIN_X, PAGE_H - 88, PAGE_W - MARGIN_X, PAGE_H - 88, 0.8);

  canvas.watermark('DEMO SCORE');
  canvas.text(MARGIN_X, 34, 7, 'F3', 'ScoreFlow demo excerpt — generated for practice, not a real edition', 0.55);
  canvas.text(PAGE_W / 2 - 3, 34, 8, 'F3', String(pageIndex + 1), 0.35);

  const systems = 8;
  const firstTop = PAGE_H - 122;
  const spacing = 84;

  for (let system = 0; system < systems; system += 1) {
    const topY = firstTop - system * spacing;
    const label = LABELS[system % LABELS.length];
    const motif = MOTIFS[(pageIndex * systems + system) % MOTIFS.length];
    drawSystem(canvas, topY, label, motif);
  }

  void totalPages;
  return canvas.toString();
}

/* --------------------------------- PDF ---------------------------------- */

const totalPages = 4;
const contents = Array.from({ length: totalPages }, (_, index) => buildPage(index, totalPages));

const objects = [];
const push = (body) => {
  objects.push(body);
  return objects.length; // 1-based object number
};

const catalogId = push('<< /Type /Catalog /Pages 2 0 R >>');
const pagesId = push(''); // filled below

const fontRegular = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
const fontItalic = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Oblique >>');
const fontBold = push('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

const pageIds = [];
for (const content of contents) {
  const streamId = push(`<< /Length ${Buffer.byteLength(content, 'latin1')} >>\nstream\n${content}\nendstream`);
  const pageId = push(
    `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${num(PAGE_W)} ${num(PAGE_H)}] ` +
    `/Resources << /Font << /F1 ${fontBold} 0 R /F2 ${fontItalic} 0 R /F3 ${fontRegular} 0 R >> >> ` +
    `/Contents ${streamId} 0 R >>`,
  );
  pageIds.push(pageId);
}

objects[pagesId - 1] =
  `<< /Type /Pages /Count ${pageIds.length} /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] >>`;

let pdf = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n';
const offsets = [];

objects.forEach((body, index) => {
  offsets.push(Buffer.byteLength(pdf, 'latin1'));
  pdf += `${index + 1} 0 obj\n${body}\nendobj\n`;
});

const xrefOffset = Buffer.byteLength(pdf, 'latin1');
pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
for (const offset of offsets) pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, Buffer.from(pdf, 'latin1'));
console.log(`Wrote ${OUT} (${contents.length} pages, ${(Buffer.byteLength(pdf, 'latin1') / 1024).toFixed(1)} kB)`);
