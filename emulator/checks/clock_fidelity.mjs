// Does the emulator draw the clock the board draws, and the one the design draws? Frames of the clock (every look, a
// spread of times and --:--, the colon on and off, forming, whole and falling apart, cream and green ink, its time
// early and late) are built by the emulator's clock.mjs and drawn by glyphs.mjs with the art's atlas, and the same by
// the firmware's own clock.h and glyphs.h built for the Mac (tools/clock_check.cpp): the glyph frames must be the same
// bytes and the pictures the same pixels. With --browser, each is also drawn in Chrome by Sage's glyph engine reading
// the time's picture (design/sage-clock.js, as sheet 25 was drawn) and compared with the bake's tolerance for a glyph
// frame (tools/export_frames.py MAX_MEAN, MAX_FAR). Frames of the time changing (sheet 27) are drawn there by
// SageClock.change, every way, a minute and an hour, through the change.
//
//   node emulator/checks/clock_fidelity.mjs [art.bin] [--browser]

import { execFileSync } from 'node:child_process';
import { readFileSync, statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { W, H, emptyAtlas, parseAtlas, draw } from '../glyphs.mjs';
import { frameTable } from '../packed.mjs';
import { newFace, newChange, learn, read, prepare, frame, FRAME_BYTES, FULL, FORM, DISSOLVE, DASH, PARTICLES, RAIN_FALL, DECODE, HOUR, NIGHT_RAIN } from '../clock.mjs';
import { difference } from './glyph_fidelity.mjs';
import { MAX_MEAN, MAX_FAR } from './vec_fidelity.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

export function buildClockCheck() {
  const src = join(ROOT, 'tools', 'clock_check.cpp'), dir = join(ROOT, 'firmware', 'src');
  const exe = join(tmpdir(), 'desk_sage_clock_check');
  const deps = [src, ...['clock.h', 'clock_cells.h', 'glyphs.h'].map(f => join(dir, f))];
  if (!existsSync(exe) || statSync(exe).mtimeMs < Math.max(...deps.map(f => statSync(f).mtimeMs)))
    execFileSync('clang++', ['-O2', '-std=c++17', '-ffp-contract=off', '-I', dir, src, '-o', exe]);
  return exe;
}

// the art's atlas, as the .bin stores it, and parsed
export function artAtlas(file) {
  const buf = new Uint8Array(readFileSync(file)), T = frameTable(buf), a = emptyAtlas();
  if (T.version < 6 || parseAtlas(buf, T.atlas, T.offsets, a) !== T.offsets) throw new Error(`${file} has no atlas`);
  return { bytes: buf.subarray(T.atlas, T.offsets), atlas: a };
}

// the frames checked: [look, four places, colon, mode, reveal, rain, green ink, t, the way it changes, from, u]
export function cases() {
  const times = [[1, 4, 2, 7], [0, 9, 0, 5], [2, 3, 5, 8], [1, 2, 3, 4], [0, 0, 0, 0], [1, 1, 1, 1], [DASH, DASH, DASH, DASH]];
  const out = [];
  for (let look = 0; look < 3; look++) for (const [i, chars] of times.entries()) {
    const t0 = 96 + 40 * i;
    out.push([look, chars, 1, FULL, 1, 0.25, 0, t0], [look, chars, 0, FULL, 1, 0.25, 0, t0 + 2], [look, chars, 1, FULL, 1, 0.25, 1, t0 + 4]);
    for (const reveal of [0, 0.1, 0.24, 0.5, 0.76, 0.9, 1]) out.push([look, chars, 1, FORM, reveal, 0.6, 0, t0 + 10], [look, chars, 1, DISSOLVE, reveal, 0.6, 0, t0 + 12]);
  }
  for (const t of [0, 2, 1000000, 4294967294]) out.push([2, [1, 4, 2, 7], 1, FULL, 1, 0.9, 0, t]);
  // the time changing (sheet 27): every way, a minute and an hour, through the change
  for (const look of [2, 0]) for (const [way, from, to] of [[PARTICLES, [1, 4, 2, 9], [1, 4, 3, 0]], [RAIN_FALL, [1, 4, 2, 9], [1, 4, 3, 0]], [DECODE, [1, 4, 2, 9], [1, 4, 3, 0]],
    [HOUR, [1, 3, 5, 9], [1, 4, 0, 0]], [NIGHT_RAIN, [2, 3, 5, 8], [2, 3, 5, 9]], [DECODE, [DASH, DASH, DASH, DASH], [0, 9, 0, 5]]])
    for (const u of [0, 0.1, 0.3, 0.5, 0.7, 0.9, 1]) out.push([look, to, 1, FULL, 1, 0.25, way === NIGHT_RAIN ? 1 : 0, 400 + 20 * u, way, from, u]);
  return out;
}

const CH = '0123456789-';
const designChars = chars => chars.map(c => c < 0 ? ' ' : CH[c]);
const NO_CHANGE = [-1, [-1, -1, -1, -1], 0];

export function compare(file = join(ROOT, 'firmware', 'data', 'sage.bin'), exe = buildClockCheck()) {
  const { bytes, atlas } = artAtlas(file), list = cases();
  const feed = [Buffer.alloc(4)]; feed[0].writeUInt32LE(bytes.length); feed.push(Buffer.from(bytes));
  for (const [look, chars, colon, mode, reveal, rain, green, t, ...change] of list) {
    const [way, from, u] = change.length ? change : NO_CHANGE;
    const b = Buffer.alloc(4 * 8 + 8 * 3 + 4 * 5 + 8);
    let o = b.writeInt32LE(look, 0);
    for (const c of chars) o = b.writeInt32LE(c, o);
    o = b.writeInt32LE(colon, o); o = b.writeInt32LE(mode, o); o = b.writeDoubleLE(reveal, o); o = b.writeDoubleLE(rain, o);
    o = b.writeInt32LE(green, o); o = b.writeDoubleLE(t, o);
    o = b.writeInt32LE(way, o); for (const c of from) o = b.writeInt32LE(c, o); b.writeDoubleLE(u, o);
    feed.push(b);
  }
  const res = execFileSync(exe, { input: Buffer.concat(feed), maxBuffer: 1 << 28 });
  const nl = res.indexOf(10), found = +res.subarray(0, nl).toString().split(' ')[1];
  const face = newFace(), moving = newChange(), out = new Uint8Array(FRAME_BYTES), fb = new Uint16Array(W * H);
  const emuFound = learn(face, atlas);
  let p = nl + 1, sameBytes = 0, samePixels = 0, glyphsMost = 0;
  const differ = [], frames = [];
  for (const [i, [look, chars, colon, mode, reveal, rain, green, t, ...change]] of list.entries()) {
    const [way, from, u] = change.length ? change : NO_CHANGE;
    const still = way >= 0 ? prepare(moving, look, way, from, chars) : null;
    read(face, look, still || chars, !!colon);
    const n = frame(face, out, mode, reveal, rain, !!green, t, still ? moving : null, u);
    draw(fb, atlas, out, 0, n);
    const len = res.readUInt32LE(p); p += 4;
    const theirs = res.subarray(p, p + len); p += len;
    const px = new Uint16Array(res.buffer.slice(res.byteOffset + p, res.byteOffset + p + W * H * 2)); p += W * H * 2;
    const okBytes = len === n && theirs.every((v, j) => v === out[j]);
    let okPx = true;
    for (let j = 0; j < W * H && okPx; j++) okPx = px[j] === fb[j];
    sameBytes += okBytes; samePixels += okPx; glyphsMost = Math.max(glyphsMost, (n - 2) / 7);
    if (!okBytes || !okPx) differ.push(i);
    frames.push({ look, chars, colon, mode, reveal, rain, green, t, way, from, u, pixels: fb.slice() });
  }
  return { frames: list.length, found, emulatorFound: emuFound, sameBytes, samePixels, glyphsMost, differ, list: frames };
}

// each frame drawn in Chrome by the design: the glyph engine reading design/sage-clock.js's picture
async function inBrowser(frames) {
  const { browser, serveStatic } = await import('./browser.mjs');
  const srv = await serveStatic(ROOT), b = await browser({ width: 300, height: 300 });
  try {
    await b.go(srv.base + '/design/sage.html');
    for (let i = 0; i < 100 && !(await b.ev('!!(window.SageGlyphs && window.SageDraw)')); i++) await new Promise(r => setTimeout(r, 50));
    await b.ev(`new Promise((res, rej) => { const s = document.createElement('script'); s.src = '/design/sage-clock.js'; s.onload = res; s.onerror = rej; document.head.append(s); })`);
    const rows = [];
    for (const f of frames) {
      const glyph = { mode: ['full', 'form', 'dissolve'][f.mode], reveal: f.reveal, rain: f.rain, colon: !!f.colon, ...(f.green ? { ink: 'green' } : {}) };
      const draw = f.way >= 0 ? `SageClock.change(x, ${JSON.stringify('abc'[f.look])}, ${JSON.stringify(designChars(f.from))}, ${JSON.stringify(designChars(f.chars))}, ${f.way}, ${f.u}, ${JSON.stringify(glyph)}, ${f.t})`
        : `SageClock.frame(x, ${JSON.stringify('abc'[f.look])}, ${JSON.stringify(designChars(f.chars))}, ${JSON.stringify(glyph)}, ${f.t})`;
      const b64 = await b.ev(`(() => { const c = document.createElement('canvas'); c.width = c.height = 240; const x = c.getContext('2d');
        ${draw};
        const d = x.getImageData(0, 0, 240, 240).data; let s = ''; for (let i = 0; i < d.length; i += 8192) s += String.fromCharCode(...d.subarray(i, i + 8192)); return btoa(s); })()`);
      rows.push(difference(f.pixels, Buffer.from(b64, 'base64')));
    }
    return rows;
  } finally { await b.close(); await srv.close(); }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), file = args.find(a => !a.startsWith('--'));
  const r = compare(file || undefined);
  const out = { file: file || 'firmware/data/sage.bin', frames: r.frames, rainGlyphsFound: r.found, emulatorFound: r.emulatorFound,
    firmware: { sameBytes: r.sameBytes, samePixels: r.samePixels, differ: r.differ }, mostGlyphs: r.glyphsMost };
  let ok = r.sameBytes === r.frames && r.samePixels === r.frames && r.found === r.emulatorFound;
  if (args.includes('--browser')) {
    const rows = await inBrowser(r.list), means = rows.map(x => x.mean).sort((a, b) => a - b);
    const outside = rows.flatMap((x, i) => x.mean > MAX_MEAN || x.far > MAX_FAR ? [i] : []);
    out.browser = { frames: rows.length, identical: rows.filter(x => !x.mean && !x.far).length, medianMean: means[means.length >> 1],
      worstMean: Math.max(...rows.map(x => x.mean)), worstFar: Math.max(...rows.map(x => x.far)), outside, tolerance: { mean_pct: MAX_MEAN, far_pixels: MAX_FAR } };
    ok = ok && !outside.length;
  }
  console.log(JSON.stringify({ ...out, ok }, null, 1));
  process.exit(ok ? 0 : 1);
}
