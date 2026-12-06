// firmware/src/clock.h, line for line: the clock (sheet 25) as a glyph frame the board builds itself from the art's
// atlas, the way Sage's glyph engine (design/sage-glyphs.js) draws Sage made of the rain. Every function mirrors the one
// of the same name there: change one, change both. The arithmetic is the engine's own (JavaScript's doubles), with one
// difference from the design: a cell's distance from the middle is Math.sqrt of the sum of squares, as the board's
// sqrt() takes it, where the design calls Math.hypot (the same value but for the last bit).
// Part of Sage's art: see LICENSE-ART.md.

import { RAIN, PRINTS, PLACES, CHARS, CELLS, FIRST } from './clock_cells.mjs';

export { RAIN };

export const N = 30;
export const MAX_GLYPHS = N * 15 + N * N;
export const FRAME_BYTES = 2 + 7 * MAX_GLYPHS;
export const DASH = 10, NONE = -1;
export const FULL = 0, FORM = 1, DISSOLVE = 2;

export function toInt32(d) { return d | 0; }
export function hash(a, b, c = 0) { let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0; h = (h ^ (h >>> 13)) * 1274126177; return ((h ^ (h >>> 16)) >>> 0) / 4294967296; }
export const jsRound = Math.round;
export const clamp01 = v => v < 0 ? 0 : v > 1 ? 1 : v;
export const seg = (t, a, b) => clamp01((t - a) / (b - a));
export const ease = u => u * u * (3 - 2 * u);
export const q = (v, step) => jsRound(v / step) * step;

export function fnv(bytes, from = 0, to = bytes.length) {
  let h = 0x811c9dc5;
  for (let i = from; i < to; i++) h = Math.imul(h ^ bytes[i], 0x01000193) >>> 0;
  return h;
}

export function newFace() {
  return { pick: new Int16Array(RAIN), found: 0, key: -1, sum: new Uint16Array(N * N * 3), lit: new Uint16Array(N * N), n: 0 };
}

// learn(): which atlas glyph is which of the rain's characters, by its record's print; one the art lacks takes the next
export function learn(f, a) {
  const own = new Int16Array(RAIN).fill(-1), ab = a.buf;
  f.found = 0;
  for (let i = 0; i < a.n; i++) {
    const g = a.rec + ((ab[a.at + 4 * i] | (ab[a.at + 4 * i + 1] << 8) | (ab[a.at + 4 * i + 2] << 16) | (ab[a.at + 4 * i + 3] << 24)) >>> 0);
    const h = fnv(ab, g, g + 4 + ab[g + 3] * ((ab[g + 2] + 1) >> 1));
    for (let k = 0; k < RAIN; k++) if (PRINTS[k] && PRINTS[k] === h && own[k] < 0) { own[k] = i; f.found++; }
  }
  for (let k = 0; k < RAIN; k++) {
    f.pick[k] = -1;
    for (let j = 0; j < RAIN && f.pick[k] < 0; j++) f.pick[k] = own[(k + j) % RAIN];
  }
  f.key = -1;
  return f.found;
}

// read(): the time's picture in a look (0 a, 1 b, 2 c) into cells; chars are four of 0 to 9, DASH or NONE
export function read(f, look, chars, colon) {
  let key = look;
  for (let p = 0; p < PLACES; p++) key = key * 16 + (chars[p] + 1);
  key = key * 2 + (colon ? 1 : 0);
  if (key === f.key) return;
  f.key = key;
  const s = f.sum;
  s.fill(0);
  const add = (from, to) => {
    for (let i = from; i < to; i++) {
      const k = CELLS[4 * i], c = k & 0x7FFF;
      if (k & 0x8000) s[c * 3] = s[c * 3 + 1] = s[c * 3 + 2] = 0;
      s[c * 3] += CELLS[4 * i + 1]; s[c * 3 + 1] += CELLS[4 * i + 2]; s[c * 3 + 2] += CELLS[4 * i + 3];
    }
  };
  for (let p = 0; p < PLACES; p++) if (chars[p] >= 0) add(FIRST[look][p * CHARS + chars[p]], FIRST[look][p * CHARS + chars[p] + 1]);
  if (colon) add(FIRST[look][PLACES * CHARS], FIRST[look][PLACES * CHARS + 1]);
  f.n = 0;
  for (let c = 0; c < N * N; c++) {
    if (!s[c * 3] && !s[c * 3 + 1] && !s[c * 3 + 2]) continue;
    const R = s[c * 3] / 64, G = s[c * 3 + 1] / 64, B = s[c * 3 + 2] / 64;
    if (0.2126 * R + 0.7152 * G + 0.0722 * B >= 12) f.lit[f.n++] = c;
  }
}

// frame(): one frame of the clock into out (a Uint8Array of FRAME_BYTES), returning its length
export function frame(f, out, mode, reveal, rain, greenInk, t) {
  let o = 0;
  out[o++] = 0; out[o++] = 0;
  const put = (x, y, ch, r, g, b, a) => {
    const gi = f.pick[ch];
    if (gi < 0) return;
    const rr = Math.min(255, jsRound(r)), gg = Math.min(255, jsRound(g)), bb = Math.min(255, jsRound(b));
    const k = jsRound(clamp01(a) * 255) / 255;
    const r8 = Math.floor(rr * k + 0.5), g8 = Math.floor(gg * k + 0.5), b8 = Math.floor(bb * k + 0.5);
    const col = ((r8 >> 3) << 11) | ((g8 >> 2) << 5) | (b8 >> 3);
    if (col === 0 && k < 1) return;
    const ix = jsRound(x) & 0xFFFF, iy = jsRound(y) & 0xFFFF;
    out[o++] = ix & 255; out[o++] = ix >> 8; out[o++] = iy & 255; out[o++] = iy >> 8;
    out[o++] = gi; out[o++] = col & 255; out[o++] = col >> 8;
  };
  if (rain > 0) for (let col = 0; col < N; col++) {
    if (hash(col, 7) > rain) continue;
    const speed = 0.35 + hash(col, 3) * 0.5;
    const len = 6 + Math.floor(hash(col, 5) * 10), head = toInt32((t * speed + hash(col, 11) * 60) % (30 + len));
    for (let i = 0; i < len; i++) {
      const row = head - i;
      if (row < 0 || row >= N) continue;
      const ch = Math.floor(hash(col, row, Math.floor(t / 5)) * RAIN);
      if (i === 0) put(col * 8 + 4, row * 8 + 4, ch, 200, 255, 195, 0.55);
      else put(col * 8 + 4, row * 8 + 4, ch, 160, 226, 153, 0.3 * (1 - i / len));
    }
  }
  for (let i = 0; i < f.n; i++) {
    const at = f.lit[i], c = at % N, r = Math.floor(at / N);
    const R = f.sum[at * 3] / 64, G = f.sum[at * 3 + 1] / 64, B = f.sum[at * 3 + 2] / 64;
    const L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    const green = G > R * 1.25 && G > B * 1.1 && L > 70;
    const dx = c - N / 2, dy = r - N / 2, dist = Math.sqrt(dx * dx + dy * dy) / (N * 0.7);
    const order = green ? 0.05 * hash(c, r, 1) : 0.12 + dist * 0.8 + 0.08 * hash(c, r, 2);
    let x = c * 8 + 4, y = r * 8 + 4, alpha = 1, flash = 0;
    if (mode === FORM) {
      const left = reveal * 1.1 - order;
      if (left < 0) continue;
      flash = Math.max(0, 1 - left * 8);
    } else if (mode === DISSOLVE) {
      const gone = (1 - reveal) * 1.1 - (1 - order);
      if (gone > 0) {
        y += gone * 240 * (0.6 + hash(c, r, 3)); alpha = Math.max(0, 1 - gone * 2.2);
        if (alpha <= 0 || y > 240) continue;
      }
    }
    if (x < -8 || x > 248 || y < -8 || y > 248 || alpha <= 0.02) continue;
    const ch = Math.floor(hash(c, r, Math.floor((t + hash(c, r, 4) * 40) / 9)) * RAIN);
    const k = Math.min(1, 0.35 + L / 230);
    if (flash > 0) put(x, y, ch, 235, 255, 230, alpha * (0.6 + 0.4 * flash));
    else if (green) put(x, y, ch, 196, 255, 190, alpha * Math.min(1, 0.55 + L / 255));
    else if (greenInk) put(x, y, ch, 120 + 90 * k, 200 + 55 * k, 120 + 80 * k, alpha * (0.45 + 0.55 * k));
    else put(x, y, ch, R * 0.25 + 230 * k * 0.75, G * 0.25 + 226 * k * 0.75, B * 0.25 + 214 * k * 0.75, alpha);
  }
  return o;
}
