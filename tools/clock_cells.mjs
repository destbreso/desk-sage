// The clock's data, read in Chrome: for each look of design/sage-clock.js, each of its four places and each character
// that can stand there (0 to 9 and "-"), and its colon, the 8 px cells it lights, as Sage's glyph engine reads a
// picture (the sums of each cell's red, green and blue); and which of the art's atlas glyphs is which of the rain's
// characters, found by rendering each one as the bake renders its atlas and matching it to the art's record. Writes
// firmware/src/clock_cells.h and emulator/clock_cells.mjs, the same numbers for the board and the emulator.
//
// Before writing, every time of day (and --:--) in every look, with the colon and without, is put together from the
// places and checked against the whole picture drawn at once: the board adds the places' cells, so they must add up.
//
//   CHROME="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" node tools/clock_cells.mjs [art.bin]
//
// A browser that renders the rain's glyphs differently from the one that baked the art finds fewer of them in its
// atlas, and says so (rain.inTheArt). Google Chrome 158 and Playwright's Chrome for Testing 148 write the same files.
// After a new bake of the art, run this again: the prints are of the art's own records.
// Part of Sage's art, as the clock's look it reads and the files it writes are: see LICENSE-ART.md.

import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, serveStatic } from '../emulator/checks/browser.mjs';
import { frameTable } from '../emulator/packed.mjs';
import { emptyAtlas, parseAtlas } from '../emulator/glyphs.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ART = process.argv[2] || join(ROOT, 'firmware', 'data', 'sage.bin');
const RAIN = readFileSync(join(ROOT, 'design', 'sage-glyphs.js'), 'utf8').match(/const RAIN = "([^"]+)"/)[1];
const KANA = 'bold 9px "Hiragino Sans", "Hiragino Kaku Gothic ProN", monospace';    // sage-glyphs.js's KANA(9)
const CHARS = '0123456789-';

export function fnv(bytes) {
  let h = 0x811c9dc5;
  for (const b of bytes) h = Math.imul(h ^ b, 0x01000193) >>> 0;
  return h;
}
// the art's atlas: each record's bytes, as the .bin stores them
function atlasRecords(file) {
  const buf = new Uint8Array(readFileSync(file)), T = frameTable(buf), a = emptyAtlas();
  if (T.version < 6 || parseAtlas(buf, T.atlas, T.offsets, a) !== T.offsets) throw new Error(`${file} has no atlas`);
  const out = [];
  for (let i = 0; i < a.n; i++) {
    const g = a.rec + (buf[a.at + 4 * i] | buf[a.at + 4 * i + 1] << 8 | buf[a.at + 4 * i + 2] << 16 | buf[a.at + 4 * i + 3] << 24);
    out.push(buf.slice(g, g + 4 + buf[g + 3] * ((buf[g + 2] + 1) >> 1)));
  }
  return out;
}

const PAGE = `(async (RAIN, KANA, CHARS) => {
  await new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/design/sage-clock.js'; s.onload = res; s.onerror = rej; document.head.append(s); });
  const C = window.SageClock, cv = document.createElement('canvas'); cv.width = cv.height = 240;
  const o = cv.getContext('2d', { willReadFrequently: true });
  // the sums of each 8 px cell's channels, as cellsOf() in sage-glyphs.js adds them up
  const sums = () => {
    const d = o.getImageData(0, 0, 240, 240).data, s = new Uint32Array(900 * 3);
    for (let y = 0; y < 240; y++) for (let x = 0; x < 240; x++) {
      const i = (y * 240 + x) * 4, c = ((y >> 3) * 30 + (x >> 3)) * 3;
      s[c] += d[i]; s[c + 1] += d[i + 1]; s[c + 2] += d[i + 2];
    }
    return s;
  };
  const lit = s => { const out = []; for (let c = 0; c < 900; c++) if (s[c * 3] || s[c * 3 + 1] || s[c * 3 + 2]) out.push([c, s[c * 3], s[c * 3 + 1], s[c * 3 + 2]]); return out; };
  const looks = {};
  for (const look of C.LOOKS) {
    const places = [];
    for (let p = 0; p < 4; p++) places.push([...CHARS].map(ch => { const four = [' ', ' ', ' ', ' ']; four[p] = ch; C.digits(o, look, four, false); return lit(sums()); }));
    // the colon is painted over the digits: a cell it covers whole shows only the colon (its index carries 0x8000)
    C.digits(o, look, [' ', ' ', ' ', ' '], true);
    const colonSums = sums(), px = o.getImageData(0, 0, 240, 240).data;
    const whole = c => { for (let y = (c / 30 | 0) * 8; y < (c / 30 | 0) * 8 + 8; y++) for (let x = c % 30 * 8; x < c % 30 * 8 + 8; x++) {
      const i = (y * 240 + x) * 4; if (px[i] !== 0x9b || px[i + 1] !== 0xe5 || px[i + 2] !== 0x9a) return false; } return true; };
    const colon = lit(colonSums).map(([c, r, g, b]) => [whole(c) ? c | 0x8000 : c, r, g, b]);
    // every time of day and --:--, colon or not: the places added up must be the whole picture
    let checked = 0, wrong = [];
    const times = [];
    for (let h = 0; h < 24; h++) for (let m = 0; m < 60; m++) times.push([...(String(h).padStart(2, '0') + String(m).padStart(2, '0'))]);
    times.push(['-', '-', '-', '-']);
    for (const t of times) for (const withColon of [false, true]) {
      C.digits(o, look, t, withColon);
      const whole = sums(), added = new Uint32Array(900 * 3);
      const add = list => { for (const [k, r, g, b] of list) {
        const c = k & 0x7FFF;
        if (k & 0x8000) added[c * 3] = added[c * 3 + 1] = added[c * 3 + 2] = 0;
        added[c * 3] += r; added[c * 3 + 1] += g; added[c * 3 + 2] += b;
      } };
      t.forEach((ch, p) => add(places[p][CHARS.indexOf(ch)]));
      if (withColon) add(colon);
      let worst = 0;
      for (let i = 0; i < whole.length; i++) worst = Math.max(worst, Math.abs(whole[i] - added[i]));
      checked++;
      if (worst) wrong.push(t.join('') + (withColon ? ' with the colon' : '') + ': ' + worst);
    }
    looks[look] = { places, colon, checked, wrong: wrong.slice(0, 10), wrongCount: wrong.length };
  }
  // the rain's characters, each drawn alone as the bake draws its atlas (tools/export_frames.py, alone()): white on a
  // clear canvas at a whole pixel, its alpha the coverage, cut to its box and to 4 bits
  const T = 256, O = 128, tc = document.createElement('canvas'); tc.width = tc.height = T;
  const g = tc.getContext('2d', { willReadFrequently: true });
  const rain = [...RAIN].map(text => {
    g.clearRect(0, 0, T, T); g.font = KANA; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#ffffff'; g.globalAlpha = 1;
    g.fillText(text, O, O);
    const d = g.getImageData(0, 0, T, T).data;
    let x0 = T, y0 = T, x1 = -1, y1 = -1;
    for (let y = 0; y < T; y++) for (let x = 0; x < T; x++) if (d[(y * T + x) * 4 + 3]) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
    const w = x1 - x0 + 1, h = y1 - y0 + 1, rec = [(x0 - O) & 255, (y0 - O) & 255, w, h];
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x += 2) {
      const q = v => Math.floor((v * 15 + 127) / 255);
      rec.push(q(d[(y * T + x) * 4 + 3]) << 4 | (x + 1 <= x1 ? q(d[(y * T + x + 1) * 4 + 3]) : 0));
    }
    return rec;
  });
  // which face the digits of A and B came out in: the browser falls back to Menlo when it has no SF Mono
  const width = f => (o.font = f, o.measureText('0').width);
  const face = width("900 112px 'SF Mono', Menlo, monospace") === width('900 112px Menlo') ? 'Menlo' : 'SF Mono';
  return { looks, rain, face, ua: navigator.userAgent };
})`;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const srv = await serveStatic(ROOT), b = await browser({ width: 300, height: 300 });
  let got;
  try {
    await b.go(srv.base + '/design/sage.html');
    for (let i = 0; i < 100 && !(await b.ev('!!(window.SageGlyphs && window.SageDraw)')); i++) await new Promise(r => setTimeout(r, 50));
    got = await b.ev(`${PAGE}(${JSON.stringify(RAIN)}, ${JSON.stringify(KANA)}, ${JSON.stringify(CHARS)})`);
  } finally { await b.close(); await srv.close(); }

  const bad = Object.entries(got.looks).filter(([, l]) => l.wrongCount);
  if (bad.length) { console.error(JSON.stringify(Object.fromEntries(bad.map(([k, l]) => [k, l.wrong])), null, 1)); throw new Error('the places do not add up to the whole picture'); }

  // the rain's characters in the art's atlas, by their records' bytes
  const art = atlasRecords(ART), artPrints = art.map(fnv), prints = [], missing = [];
  if (new Set(artPrints).size !== artPrints.length) throw new Error('two of the art\'s atlas records have the same print');
  got.rain.forEach((rec, k) => {
    const i = art.findIndex(r => r.length === rec.length && r.every((v, j) => v === rec[j]));
    if (i < 0) missing.push(RAIN[k]);
    prints.push(i < 0 ? 0 : artPrints[i]);
  });

  const lines = [], flat = [], first = [];
  for (const look of ['a', 'b', 'c']) {
    const L = got.looks[look], row = [];
    for (let p = 0; p < 4; p++) for (let ch = 0; ch < CHARS.length; ch++) { row.push(flat.length / 4); for (const c of L.places[p][ch]) flat.push(...c); }
    row.push(flat.length / 4); for (const c of L.colon) flat.push(...c);
    row.push(flat.length / 4);
    first.push(row);
  }
  if (flat.length / 4 > 65535) throw new Error('too many cells for a u16 index');
  const cHeader = `// Generated by tools/clock_cells.mjs from design/sage-clock.js and the art's atlas: do not edit by hand.
// The clock's cells (sheet 25) and the rain's glyphs in the art, for firmware/src/clock.h; emulator/clock_cells.mjs
// holds the same numbers. Part of Sage's art: see LICENSE-ART.md.
#pragma once
#include <stdint.h>

namespace clockcells {

constexpr int RAIN = ${RAIN.length};                     // the rain's characters, in design/sage-glyphs.js's order
// each one's record in the art's atlas, as the FNV-1a of its bytes (0: the art did not have it when this was made)
constexpr uint32_t PRINTS[RAIN] = {
${chunk(prints.map(v => '0x' + v.toString(16).padStart(8, '0')), 8).map(r => '  ' + r.join(', ') + ',').join('\n')}
};
constexpr int LOOKS = 3, PLACES = 4, CHARS = ${CHARS.length};   // a, b, c; the hours' tens and units, the minutes'; 0 to 9 and "-"
// the cells each character lights at each place, then the colon's: cell (row * 30 + column), and the sums of its 64
// pixels' red, green and blue; a colon's cell with 0x8000 in its index is covered whole by it, and shows only the colon
constexpr uint16_t CELLS[][4] = {
${chunk(chunk(flat, 4).map(c => `{${c.join(',')}}`), 8).map(r => '  ' + r.join(', ') + ',').join('\n')}
};
// where each place and character starts in CELLS (place * CHARS + character), then the colon, then the end
constexpr uint16_t FIRST[LOOKS][PLACES * CHARS + 2] = {
${first.map(r => '  {' + r.join(', ') + '},').join('\n')}
};

}  // namespace clockcells
`;
  const jsModule = `// Generated by tools/clock_cells.mjs from design/sage-clock.js and the art's atlas: do not edit by hand.
// The same numbers as firmware/src/clock_cells.h, for emulator/clock.mjs. Part of Sage's art: see LICENSE-ART.md.

export const RAIN = ${RAIN.length};
export const PRINTS = [${prints.join(', ')}];
export const LOOKS = 3, PLACES = 4, CHARS = ${CHARS.length};
export const CELLS = Uint16Array.from([${flat.join(',')}]);
export const FIRST = [
${first.map(r => '  [' + r.join(', ') + '],').join('\n')}
];
`;
  writeFileSync(join(ROOT, 'firmware', 'src', 'clock_cells.h'), cHeader);
  writeFileSync(join(ROOT, 'emulator', 'clock_cells.mjs'), jsModule);
  console.log(JSON.stringify({
    browser: got.ua.match(/Chrome\/[\d.]+/)?.[0], digitsOfAandB: got.face, art: ART, atlasGlyphs: art.length,
    rain: { characters: RAIN.length, inTheArt: RAIN.length - missing.length, missing: missing.join('') },
    cells: flat.length / 4, bytes: flat.length * 2,
    checked: Object.fromEntries(Object.entries(got.looks).map(([k, l]) => [k, `${l.checked} pictures, all add up`])),
  }, null, 1));
}

function chunk(a, n) { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; }
