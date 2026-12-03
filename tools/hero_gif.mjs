// The README's first picture: the device on the Mac mini, Sage alive in the prism, keeping its balance when the cube is
// tilted, falling apart into the rain's glyphs after a long shake and pulling itself together, and happy in glyphs at
// the end, as one wide GIF. Made as tools/live_gif.mjs makes
// its own: the emulator's capture mode, the board's clock stepped one GIF frame at a time, every frame the board's
// own picture. The board is told what a bridge would tell it (its heartbeat, and the acts its mind would choose);
// the tilt and the shake are the demo's own gestures, felt by the board's motion code.
//
//   node tools/hero_gif.mjs [out.gif] [sage.bin]
//   (defaults: gallery/hero.gif, firmware/data/sage.bin; needs ffmpeg and Chromium, see emulator/checks/browser.mjs)

import { spawn } from 'node:child_process';
import { statSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { browser, serveStatic, waitFor } from '../emulator/checks/browser.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const [out = join(ROOT, 'gallery', 'hero.gif'), art = join(ROOT, 'firmware', 'data', 'sage.bin')] = process.argv.slice(2);
const W = 720, H = 405, FPS = 12, SECONDS = 21, COLOURS = 96;
// at which second: a command for the board, or a gesture of the demo's hand. With the bridge there the board only
// reports a shake ("shake 3.0" about 3 s in), so the act after it is the one the mind chooses for a long shake: it
// loosens into glyphs, and forms again on its own.
const SCRIPT = [[0, 'h 43200'], [0, 's idle'], [0.6, 'gesture tilt-left'], [3.6, 'gesture shake-long'],
  [6.8, 'e glyph_dissolve'], [15, 'e glyph_joy']];
// the camera: a slow swing either side of the front, once in the GIF's length, so the loop has no seam
const view = t => ({ az: 10 + 12 * Math.sin(2 * Math.PI * t / SECONDS), el: 22 - 2 * Math.cos(2 * Math.PI * t / SECONDS), D: 112, target: { x: 0, y: 36, z: -2 } });

const web = await serveStatic(ROOT);
const page = await browser({ width: W, height: H });
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', String(FPS), '-i', '-',
  '-vf', `split[a][b];[a]palettegen=max_colors=${COLOURS}:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, '-loop', '0', out], { stdio: ['pipe', 'inherit', 'inherit'] });
try {
  await page.go(`${web.base}/emulator/?capture&art=${encodeURIComponent('/' + relative(ROOT, art))}`);
  await waitFor('the board and the 3D view', () => page.ev('!!(window.__emu && window.__emu.board && window.__emu.board.A.ok && window.__emu.realistic)'), 90000);
  // boot: it forms out of the rain; let that end in its idle loop before the GIF starts
  await page.ev(`(() => { window.__emu.send('h 43200'); window.__emu.advance(6000); })()`);
  const steps = SCRIPT.slice();
  for (let f = 0; f < FPS * SECONDS; f++) {
    const t = f / FPS;
    while (steps.length && steps[0][0] <= t) {
      const [, what] = steps.shift();
      await page.ev(what.startsWith('gesture ') ? `window.__emu.gesture(${JSON.stringify(what.slice(8))})` : `window.__emu.send(${JSON.stringify(what)})`);
    }
    await page.ev(`(() => { window.__emu.advance(${1000 / FPS}); window.__emu.still(${JSON.stringify(view(t))}); })()`);
    const png = Buffer.from(await page.shot(), 'base64');
    if (!ff.stdin.write(png)) await new Promise(r => ff.stdin.once('drain', r));
  }
  ff.stdin.end();
  const code = await new Promise(r => ff.on('close', r));
  console.log(JSON.stringify({ out, frames: FPS * SECONDS, seconds: SECONDS, bytes: statSync(out).size, ffmpeg: code, errors: page.errors.filter(e => !/404.*\/emulator\/art\.bin|events/.test(e)) }));
} finally {
  await page.close();
  await web.close();
}
