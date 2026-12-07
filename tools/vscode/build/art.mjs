// Sage's pictures for the extension, drawn by Sage's own code (design/sage.html) in headless Chromium: the 128 by 128
// icon and the walkthrough's pictures, each drawn at its own size (the canvas scaled under every transform the drawing
// sets, so the lines stay crisp, not a 240 frame resized). What it writes is Sage's art (CC BY-NC-ND 4.0,
// LICENSE-ART.md); this script is MIT.
//   node tools/vscode/build/art.mjs
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..', '..', '..'), MEDIA = join(HERE, '..', 'media');
const { browser, sleep } = await import(join(ROOT, 'emulator', 'checks', 'browser.mjs'));

const PICTURES = [
  // the icon: its head, centred, a little turned, on the prism's black
  ['icon-128.png', 128, { pose: { z: 1, zoom: 0.96, camY: 5, headYaw: 0.12, antenna: 1 } }],
  // Get Started: the bridge (Sage waiting), Claude Code's hooks (reading), finding Sage (hello), the editor (writing)
  ['walkthrough/bridge.png', 400, { act: 'idle', tick: 60 }],
  ['walkthrough/hooks.png', 400, { act: 'holo_read', tick: 60 }],
  ['walkthrough/find.png', 400, { act: 'hello', tick: 22 }],
  ['walkthrough/editor.png', 400, { act: 'holo_write', tick: 98 }],
];

const b = await browser({ width: 400, height: 400 });
try {
  await b.go('file://' + join(ROOT, 'design', 'sage.html'));
  for (let i = 0; i < 200 && !(await b.ev('!!(window.__sage && window.SageDraw)')); i++) await sleep(50);
  await b.ev('window.requestAnimationFrame = () => 0; true');
  await sleep(150);
  mkdirSync(join(MEDIA, 'walkthrough'), { recursive: true });
  for (const [name, size, what] of PICTURES) {
    const url = await b.ev(`(() => {
      const size = ${size}, what = ${JSON.stringify(what)}, c = Object.assign(document.createElement('canvas'), { width: size, height: size });
      const real = c.getContext('2d'), s = size / 240;
      real.setTransform(s, 0, 0, s, 0, 0);
      const ctx = new Proxy(real, { get(t, k) { if (k === 'setTransform') return (a, b, cc, d, e, f) => t.setTransform(a * s, b * s, cc * s, d * s, e * s, f * s);
        const v = t[k]; return typeof v === 'function' ? v.bind(t) : v; }, set(t, k, v) { t[k] = v; return true; } });
      if (what.act) { const S = window.__sage, a = S.LOOPS[what.act] ? S.at(what.act, what.tick) : S.atSeq(what.act, what.tick); S.render(ctx, 'idle', a.id, what.tick); }
      else { ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 240, 240); SageDraw.drawSage(ctx, what.pose, 0); }
      return c.toDataURL('image/png');
    })()`);
    writeFileSync(join(MEDIA, name), Buffer.from(url.split(',')[1], 'base64'));
    console.log('wrote', name, size);
  }
  if (b.errors.length) { console.error(b.errors.slice(0, 5)); process.exitCode = 1; }
} finally { await b.close(); }
