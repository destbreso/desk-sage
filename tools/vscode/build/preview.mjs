// The panel's real page in headless Chromium, in VS Code's Dark Modern and Light Modern colours, driven by the
// messages the extension host sends it: each state of sheets 01 to 04 captured as a PNG, to look at beside the mockups,
// and the controls' roles and states checked. The replica plays the real art (firmware/data/sage.bin).
//   node tools/vscode/build/vendor.mjs && node tools/vscode/build/preview.mjs <folder for the PNGs>
import { createServer } from 'node:http';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), EXT = join(HERE, '..'), ROOT = join(EXT, '..', '..');
const { browser, sleep } = await import(join(ROOT, 'emulator', 'checks', 'browser.mjs'));
const OUT = process.argv[2] || join(EXT, 'preview');
const CODICON = '/Applications/Visual Studio Code.app/Contents/Resources/app/out/media/codicon.ttf';

const THEMES = {
  dark: { cls: 'vscode-dark', vars: { 'sideBar-background': '#181818', foreground: '#cccccc', descriptionForeground: '#9d9d9d', 'input-background': '#313131', 'input-border': '#3c3c3c',
    'input-foreground': '#cccccc', focusBorder: '#0078d4', 'toolbar-hoverBackground': 'rgba(90, 93, 94, 0.31)', 'sideBarSectionHeader-border': '#2b2b2b', 'sideBarSectionHeader-foreground': '#cccccc',
    'button-background': '#0078d4', 'button-foreground': '#ffffff', 'button-hoverBackground': '#026ec1', 'button-secondaryBackground': '#313131', 'button-secondaryForeground': '#cccccc',
    'textLink-foreground': '#4daafc', 'editorHoverWidget-background': '#202020', 'editorHoverWidget-border': '#454545', 'list-activeSelectionBackground': '#04395e',
    'list-activeSelectionForeground': '#ffffff', 'list-hoverBackground': '#2a2d2e', 'dropdown-background': '#313131', 'widget-shadow': 'rgba(0, 0, 0, 0.36)' } },
  light: { cls: 'vscode-light', vars: { 'sideBar-background': '#f8f8f8', foreground: '#3b3b3b', descriptionForeground: '#6f6f6f', 'input-background': '#ffffff', 'input-border': '#cecece',
    'input-foreground': '#3b3b3b', focusBorder: '#005fb8', 'toolbar-hoverBackground': 'rgba(184, 184, 184, 0.31)', 'sideBarSectionHeader-border': '#e5e5e5', 'sideBarSectionHeader-foreground': '#3b3b3b',
    'button-background': '#005fb8', 'button-foreground': '#ffffff', 'button-hoverBackground': '#0258a8', 'button-secondaryBackground': '#e5e5e5', 'button-secondaryForeground': '#3b3b3b',
    'textLink-foreground': '#005fb8', 'editorHoverWidget-background': '#f8f8f8', 'editorHoverWidget-border': '#c8c8c8', 'list-activeSelectionBackground': '#e8e8e8',
    'list-activeSelectionForeground': '#000000', 'list-hoverBackground': '#f2f2f2', 'dropdown-background': '#ffffff', 'widget-shadow': 'rgba(0, 0, 0, 0.16)' } },
};

// the page as the host writes it, its placeholders filled for this server; VS Code's acquireVsCodeApi stood in for
function page(theme) {
  const t = THEMES[theme];
  const vars = Object.entries({ ...t.vars, 'editor-font-family': 'Menlo, Monaco, "Courier New", monospace', 'font-family': '-apple-system, BlinkMacSystemFont, sans-serif' }).map(([k, v]) => `--vscode-${k}: ${v};`).join(' ');
  return readFileSync(join(EXT, 'webview', 'panel.html'), 'utf8')
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '')
    .replace(/\{\{(\w+)\}\}/g, (_, k) => ({ nonce: 'preview', css: '/ext/webview/panel.css', script: '/ext/webview/panel.js', codicon: '/codicon.ttf', emulator: '/ext/webview/emulator', silhouette: '/ext/media/activity-sage.svg' })[k] ?? '')
    .replace('<html lang="en">', `<html lang="en" style='${vars}'>`)
    .replace('<body ', `<body class="${t.cls}" `)
    .replace('<script nonce', '<script>window.__out = []; window.__state = null; window.acquireVsCodeApi = () => ({ postMessage: (m) => window.__out.push(m), getState: () => window.__state, setState: (s) => { window.__state = s; } });</script><script nonce');
}
const TYPES = { '.html': 'text/html; charset=utf-8', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.bin': 'application/octet-stream', '.json': 'application/json' };
const server = createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  let file = null, body = null;
  if (u.pathname.startsWith('/page/')) body = page(u.pathname.slice(6));
  else if (u.pathname === '/codicon.ttf') file = CODICON;
  else if (u.pathname === '/art.bin') file = join(ROOT, 'firmware', 'data', 'sage.bin');
  else if (u.pathname.startsWith('/ext/')) file = join(EXT, normalize(u.pathname.slice(5)));
  if (file && !existsSync(file)) file = null;
  if (body == null && !file) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': body != null ? TYPES['.html'] : TYPES[extname(file)] || 'application/octet-stream' });
  res.end(body ?? readFileSync(file));
});
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}`;

// what the host would send: the view for each state, with sample data as the mockups had it
const NOW = Date.now() / 1000;
const live = { phase: 'live', mood: 'working', moodKey: 'working', napping: false, sessions: 2, link: 'usb', wifi: null, heard: 1, playing: { act: 'holo_read', since: NOW - 2 },
  battery: { left: 0.64 }, clock: { on: false, state: 'off', look: 'c', idle: 3, time: '14:32' }, mind: { ready: true, acts: 64 },
  lately: [[NOW - 20, 'reading', 'holo_read', 'claude'], [NOW - 47, 'tests failed', 'work_tests_fail', 'editor'], [NOW - 136, 'a file saved', 'fidget_mark', 'editor'], [NOW - 151, 'a tap', 'tap_hello', 'board'], [NOW - 325, 'a push', 'life_deploy', 'claude']]
    .map(([t, what, act, source]) => ({ t, what, act, source })),
  settings: { clock_look: 'c', clock_idle: 3, tap_g: 0.15, mind: true, slack_vip_minutes: 30 }, boardFirst: { clock_look: 'c', clock_idle: 3 } };
const TELLS = { saves: true, builds: true, debugging: true, git: true, errors: true, taskStarts: false };
const CATALOGUE = JSON.parse(readFileSync(join(EXT, 'webview', 'acts.json'), 'utf8'));
const NAMES = Object.keys(CATALOGUE).concat(['hello']).sort();

const b = await browser({ width: 380, height: 900 });
const failures = [];
const check = (what, ok) => { if (!ok) failures.push(what); };
let W = 380;
async function open(theme, { art = true, folds, width = 380 } = {}) {
  W = width;
  await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: 900, deviceScaleFactor: 2, mobile: false });
  await b.ev('window.__out = null; true').catch(() => {});
  await b.go(`${base}/page/${theme}?${Math.random()}`);
  // (this page, loaded, its script started: not the one before it still unloading)
  for (let i = 0; i < 200 && !(await b.ev(`location.pathname === '/page/${theme}' && document.readyState === 'complete' && !!(window.__out && window.__out.length)`).catch(() => false)); i++) await sleep(30);
  if (folds) await b.ev(`(() => { for (const [h, on] of ${JSON.stringify(folds)}) { const el = document.getElementById(h); if ((el.getAttribute('aria-expanded') === 'true') !== on) el.click(); } })()`);
  await post({ type: 'init', acts: CATALOGUE });
  await post({ type: 'acts', names: NAMES });
  if (art) {
    await b.ev(`fetch('/art.bin').then((r) => r.arrayBuffer()).then((buf) => window.postMessage({ type: 'art', bytes: new Uint8Array(buf) }, '*'))`);
    await post({ type: 'replica', lines: ['h 52320', 'C idle 0', 'C c', 's working', 'o 2 0 0'] });
  }
}
const post = (m) => b.ev(`window.postMessage(${JSON.stringify(m)}, '*'); new Promise((r) => setTimeout(r, 60))`);
// (the whole panel, or one part of it)
async function shot(name, part = 'app') {
  const h = await b.ev("Math.ceil(document.getElementById('app').getBoundingClientRect().bottom)");
  await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: h, deviceScaleFactor: 2, mobile: false });
  await sleep(250);
  const [y, bottom] = await b.ev(`(() => { const r = document.getElementById('${part}').getBoundingClientRect(); return [Math.floor(r.top), Math.ceil(r.bottom)]; })()`);
  writeFileSync(join(OUT, `${name}.png`), Buffer.from(await b.shot({ x: 0, y, width: W, height: bottom - y }), 'base64'));
  await b.send('Emulation.setDeviceMetricsOverride', { width: W, height: 900, deviceScaleFactor: 2, mobile: false });
  console.log(name, W, 'x', bottom - y);
}

try {
  mkdirSync(OUT, { recursive: true });
  // 01, 02: the panel live, dark (settings folded, a played act said, frames on) and light (settings open, waiting)
  for (const theme of ['dark', 'light']) {
    await open(theme, { folds: [['setHead', theme === 'light']] });
    await post({ type: 'view', view: live, tells: TELLS, readouts: { turns: false, frames: theme === 'dark' } });
    await post({ type: 'replica', lines: ['e holo_read'] });
    await sleep(6000);                                    // (the replica forms out of the rain, as a board does when it starts, then reads)
    if (theme === 'dark') {
      for (const l of ['fd holo_read 58 21406', 'fd holo_read 59 19872', 'fd holo_read 60 63118', 'fd holo_read 61 20544', 'fd holo_read 62 18937', 'fd holo_read 63 22015']) await post({ type: 'readout', line: l });
      await b.ev(`document.getElementById('act').value = 'holo_delegate_two'`);
      await b.ev(`document.getElementById('play').click()`);
      await post({ type: 'result', id: 1, ok: true, message: 'holo_delegate_two played, 14:32' });
    } else {
      await b.ev(`document.getElementById('act').value = 'holo_delegate_two'; document.getElementById('play').click()`);
      await sleep(350);                                   // (waiting shows after a quarter of a second)
    }
    await sleep(200);
    await shot(`panel-${theme}`);
  }
  // the roles and states a screen reader reads
  check('the clock is a toggle button', await b.ev(`document.getElementById('clock').getAttribute('aria-pressed') === 'false'`));
  check('the act picker is a combobox with its list', await b.ev(`(() => { const i = document.getElementById('act'); return i.getAttribute('role') === 'combobox' && i.getAttribute('aria-controls') === 'actList'; })()`));
  check('the feedback line is a polite live region', await b.ev(`document.getElementById('note').getAttribute('aria-live') === 'polite'`));
  check('the clock look is a radio group, one checked', await b.ev(`document.querySelectorAll('#look [role=radio][aria-checked=true]').length === 1`));
  check('the mind is a switch', await b.ev(`document.getElementById('mind').getAttribute('role') === 'switch'`));
  check('the play button waits with aria-busy', await b.ev(`document.getElementById('play').getAttribute('aria-busy') === 'true'`));

  // 03: the empty and offline states, dark
  await open('dark', { art: false });
  await post({ type: 'view', view: { phase: 'bridge-off', firstRun: true }, tells: TELLS });
  check('a first run shows the welcome and nothing else', await b.ev(`!document.getElementById('welcome').hidden && document.getElementById('now').hidden`));
  await shot('state-first-run');
  await post({ type: 'view', view: { phase: 'bridge-off', firstRun: false }, tells: TELLS });
  check('with the bridge off, the controls say why', await b.ev(`document.getElementById('clock').getAttribute('aria-disabled') === 'true' && document.getElementById('clock').dataset.why === "The bridge isn't running."`));
  await shot('state-bridge-off');
  await open('dark');
  await post({ type: 'view', view: { ...live, phase: 'no-board', link: null, heard: 70, playing: null }, tells: TELLS });
  await post({ type: 'replica', lines: ['s idle'] });
  await sleep(2600);
  await shot('state-no-board');
  await open('dark');
  await post({ type: 'view', view: { ...live, mood: 'asleep', napping: true, link: 'wifi', wifi: { rssi: -58, host: 'sage.local' }, sessions: 0, playing: null,
    lately: [{ t: NOW - 40, what: 'Claude stopped', act: 'done_glider', source: 'claude' }] }, tells: TELLS });
  await post({ type: 'replica', lines: ['s night'] });
  await sleep(2600);
  await shot('state-wifi-napping');

  // 04: feedback, the act list open, a tooltip, a failure
  await open('light', { art: false });
  await post({ type: 'view', view: live, tells: TELLS });
  await b.ev(`(() => { const i = document.getElementById('act'); i.value = 'deleg'; i.focus(); i.dispatchEvent(new Event('input')); })()`);
  await sleep(100);
  check('typing filters the list', await b.ev(`document.querySelectorAll('#actList li[role=option][id]').length === 3`));
  check('the first match is the active one', await b.ev(`document.getElementById('act').getAttribute('aria-activedescendant') === 'act-0'`));
  await shot('feedback-act-list-light');
  await b.ev(`document.getElementById('act').blur()`);
  await sleep(200);
  await b.ev(`document.getElementById('clock').click()`);
  await post({ type: 'result', id: 1, ok: false, message: "Sage didn't answer: it isn't connected. Try again when its antenna is lit." });
  check('a failure stays on the button', await b.ev(`document.getElementById('clock').classList.contains('failed')`));
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 100, y: 268 });
  const r = await b.ev(`(() => { const r = document.getElementById('nap').getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: r[0], y: r[1] });
  await sleep(700);
  check('a tooltip in plain words', await b.ev(`!document.getElementById('tip').hidden && /sleeps now/.test(document.getElementById('tip').textContent)`));
  await shot('feedback-failed-tooltip-light');

  // 05: the settings before the board has said its clock: its first values greyed, never as values; then what it says
  await open('dark', { art: false, folds: [['setHead', true]] });
  await post({ type: 'view', view: { ...live, clock: null, settings: { ...live.settings, clock_look: null, clock_idle: null } }, tells: TELLS });
  const field = (id) => b.ev(`(() => { const e = document.getElementById('${id}'); return { value: e.value, placeholder: e.placeholder, tip: e.dataset.tip }; })()`);
  let saver = await field('saver'), tap = await field('tap');
  check('the screen saver not yet said: empty, its default greyed and said in its tip', saver.value === '' && saver.placeholder === '3' && /Not said by the board yet: 3 is its default/.test(saver.tip));
  check('the tap threshold the board said is shown as its value', tap.value === '0.15' && tap.placeholder === '');
  check('the clock look not yet said: none checked, its default marked and said in the tip', await b.ev(`(() => { const g = document.getElementById('look');
    return !g.querySelector('[aria-checked=true]') && g.querySelector('[data-look=c]').classList.contains('first') && /segments is its default/.test(g.dataset.tip); })()`));
  await shot('settings-not-said-dark');
  await post({ type: 'view', view: { ...live, clock: { ...live.clock, look: 'b', idle: 5 }, settings: { ...live.settings, clock_look: 'b', clock_idle: 5 } }, tells: TELLS });
  saver = await field('saver');
  check('once said, the board\'s values are the values', saver.value === '5' && saver.placeholder === '' && !/Not said/.test(saver.tip)
    && await b.ev(`document.querySelector('#look [data-look=b]').getAttribute('aria-checked') === 'true' && !document.querySelector('#look .first')`));
  await post({ type: 'view', view: { ...live, settings: { ...live.settings, tap_g: null } }, tells: TELLS });
  tap = await field('tap');
  check('a tap threshold not yet said is empty, and its tip says so', tap.value === '' && tap.placeholder === '' && /Not said by the board yet\.$/.test(tap.tip));

  // 06: the settings in a narrow sidebar, after every segment of the look and the mind's switch were clicked: no icon
  // left in them, no segment's words wrapped or cut, nothing past the panel's edge. Then the editor's boxes, unticked,
  // stay so while views sent before the setting was written still say they are on
  const lastOut = () => b.ev('window.__out.at(-1)');
  for (const width of [300, 240, 200, 170]) {
    await open('dark', { art: false, folds: [['setHead', true]], width });
    let shown = { ...live, settings: { ...live.settings } };
    await post({ type: 'view', view: shown, tells: TELLS });
    for (const [sel, change] of [['#look [data-look=a]', { clock_look: 'a' }], ['#look [data-look=b]', { clock_look: 'b' }], ['#look [data-look=c]', { clock_look: 'c' }], ['#mind', { mind: false }]]) {
      await b.ev(`document.querySelector('${sel}').click()`);
      await sleep(320);                                   // (long enough to wait, as a slow board makes it)
      check(`${width} px: ${sel} waits without an icon`, await b.ev(`!document.querySelector('${sel} i')`));
      await post({ type: 'result', id: (await lastOut()).id, ok: true, message: 'saved' });
      shown = { ...shown, settings: { ...shown.settings, ...change }, mind: change.mind === false ? { ready: false, off: true } : shown.mind };
      await post({ type: 'view', view: shown, tells: TELLS });
    }
    await sleep(1700);                                    // (past the moment a button shows it was done)
    check(`${width} px: no icon left in the look or the switch`, await b.ev(`!document.querySelector('#look i, #mind i, .sw i')`));
    check(`${width} px: the switch says off`, await b.ev(`document.getElementById('mind').getAttribute('aria-checked') === 'false'`));
    const fit = await b.ev(`(() => {
      const edge = document.documentElement.clientWidth, segs = [...document.querySelectorAll('#look button')];
      const body = document.getElementById('setBody');
      return { scroll: body.scrollWidth <= body.clientWidth, oneLine: segs.every((x) => x.offsetHeight === 22 && x.scrollWidth <= x.clientWidth && x.scrollHeight <= x.clientHeight),
        // (every control and every word of the settings inside the body's right padding, a segment's shared border allowed)
        past: [...document.querySelectorAll('#setBody :is(button, input, label, .k, .hint, #mindWord)')].filter((x) => x.getBoundingClientRect().right > edge - 13).map((x) => x.id || x.textContent.trim() || x.className),
        checked: document.querySelector('#look [aria-checked=true]').dataset.look }; })()`);
    check(`${width} px: nothing past the panel's edge${fit.past.length ? `: ${fit.past.join(', ')}` : ''}`, fit.scroll && !fit.past.length);
    check(`${width} px: every segment's words on one line, none cut`, fit.oneLine);
    check(`${width} px: the look the board took is the one checked`, fit.checked === 'c');
    await shot(`settings-${width}-dark`, 'setSec');
  }
  // a button with no icon of its own shows one only for the moment; one with its own gets it back
  await open('dark', { art: false, width: 300 });
  await post({ type: 'view', view: live, tells: TELLS });
  for (const id of ['nap', 'clock']) {
    await b.ev(`document.getElementById('${id}').click()`);
    await sleep(320);
    await post({ type: 'result', id: (await lastOut()).id, ok: true, message: 'done' });
    check(`${id} shows it was done`, await b.ev(`!!document.querySelector('#${id} .i-check')`));
  }
  await sleep(1700);
  check('the nap button left as it was, with no icon', await b.ev(`document.getElementById('nap').querySelectorAll('i').length === 0`));
  check('the clock button given its own icon back', await b.ev(`document.querySelectorAll('#clock i').length === 1 && document.querySelector('#clock i').className === 'ci i-watch'`));
  // the editor's boxes
  await open('dark', { art: false, folds: [['setHead', true]], width: 300 });
  await post({ type: 'view', view: live, tells: TELLS });
  const box = (what) => b.ev(`document.querySelector('[data-tell=${what}]').checked`);
  await b.ev(`document.querySelector('[data-tell=saves]').click()`);
  const told = await lastOut();
  check('unticking a box asks for it written', told.type === 'tell' && told.what === 'saves' && told.on === false);
  await post({ type: 'view', view: live, tells: TELLS });
  check('a view sent before it was written does not tick it again', !(await box('saves')));
  await post({ type: 'result', id: told.id, ok: true, message: "the editor doesn't tell Sage about saves" });
  await b.ev(`document.getElementById('turns').click()`);
  check('once written it stays unticked, whatever draws the panel again', !(await box('saves')));
  await post({ type: 'view', view: live, tells: { ...TELLS, saves: false } });
  check('and the views after it agree', !(await box('saves')));
  await b.ev(`document.querySelector('[data-tell=builds]').click()`);
  await post({ type: 'result', id: (await lastOut()).id, ok: false, message: "Couldn't save it in your settings" });
  check('a box that could not be written goes back to what the settings say', await box('builds'));
  await b.ev(`document.getElementById('tells').scrollIntoView({ block: 'center' })`);
  await sleep(100);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 1, y: 1 });
  const at = await b.ev(`(() => { const r = document.querySelector('[data-tell=git]').parentElement.getBoundingClientRect(); return [r.left + 30, r.top + r.height / 2]; })()`);
  await b.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at[0], y: at[1] });
  await sleep(700);
  check('each box explains itself', await b.ev(`!document.getElementById('tip').hidden && /never the branch/.test(document.getElementById('tip').textContent)`));
  // (as it is on screen, the tip open: the clip in the page's coordinates)
  const clip = await b.ev(`(() => { const a = document.getElementById('tellsHead').getBoundingClientRect(), t = document.getElementById('tip').getBoundingClientRect();
    const top = Math.min(a.top, t.top) - 8, bottom = Math.max(document.getElementById('tells').getBoundingClientRect().bottom, t.bottom) + 8;
    return { x: 0, y: Math.floor(top + scrollY), width: ${W}, height: Math.ceil(bottom - top) }; })()`);
  writeFileSync(join(OUT, 'settings-tells-tip-dark.png'), Buffer.from(await b.shot(clip), 'base64'));
  console.log('settings-tells-tip-dark', clip.width, 'x', clip.height);
  if (b.errors.length) failures.push(...b.errors.slice(0, 5));
} catch (e) {
  failures.push(String(e && e.stack || e));
} finally {
  // (Chrome may still be writing its profile as it goes: a moment, and the removal tried again)
  try { await b.close(); } catch { await sleep(1000); try { await b.close(); } catch { /* left for the system's temp cleaning */ } }
  server.close();
}
if (failures.length) { console.error('failed:', failures); process.exitCode = 1; } else console.log('every check passed');
