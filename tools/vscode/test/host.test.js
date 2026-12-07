// The extension as a whole, in a fake VS Code against a fake bridge on this machine: what it registers, the status
// bar in each of its states, the panel's page and its policy, every action asked from the panel or the palette and
// what it says back, the readouts and the replica's lines, an older bridge without the stream, and the bridge gone.
//   node --test tools/vscode/test/*.test.js
'use strict';
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.DESKBUDDY_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'desk-sage-ext-'));
const F = require('./fake-vscode');
const { fakeBridge } = require('./fake-bridge');
const { view, barText } = require('../model');

const until = async (what, fn, ms = 3000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 15)); } throw new Error(`timed out: ${what}`); };
const COMMANDS = ['openPanel', 'playAct', 'clockOn', 'clockOff', 'nap', 'wake', 'turnReport', 'frameLog', 'mindOff', 'mindOn', 'showLog', 'openSettings', 'getStarted',
  'startBridge', 'installBridge', 'installHooks', 'openEmulator'].map((c) => `deskSage.${c}`);
let fb, api, panelView;
after(async () => { if (api) api.bridge.stop(); if (fb) await fb.close(); });

test('activated, it registers its panel, its status bar item and its commands, and finds the bridge', async () => {
  fb = await fakeBridge();
  F.config['deskSage.port'] = fb.port;
  api = require('../extension.js').activate(F.context());
  await until('the bridge', () => api.bridge.up === true && api.bridge.status);
  for (const id of COMMANDS) assert.equal(typeof F.commands[id], 'function', id);
  assert.ok(F.providers['deskSage.panel'], 'the panel');
  const it = F.items[0];
  assert.equal(it.name, 'Desk Sage');
  assert.equal(it.command, 'deskSage.openPanel');
  await until('the item', () => it.text === '$(desk-sage) working $(circle-filled)');
  assert.equal(it.backgroundColor, undefined);
  assert.equal(it.accessibilityInformation.label, 'Desk Sage: working, connected by USB');
  assert.match(it.tooltip.value, /\*\*Desk Sage\*\*/);
  for (const c of ['openPanel', 'nap', 'clockOn', 'playAct']) assert.match(it.tooltip.value, new RegExp(`command:deskSage\\.${c}\\)`));
  assert.ok(it.tooltip.isTrusted.enabledCommands.includes('deskSage.nap'));
  assert.equal(F.contexts['deskSage.bridgeUp'], true);
  assert.equal(F.contexts['deskSage.boardConnected'], true);
});

test('the panel\'s page: a strict policy, its own files only, and nothing that could reach the bridge', async () => {
  panelView = F.webviewView();
  F.providers['deskSage.panel'].resolveWebviewView(panelView);
  const html = panelView.webview.html, csp = (html.match(/content="([^"]+)"/) || [])[1];
  assert.match(csp, /default-src 'none'/);
  assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval|connect-src|\*/);
  const nonce = (csp.match(/'nonce-([^']+)'/) || [])[1];
  assert.ok(nonce && html.includes(`<script nonce="${nonce}"`), 'the script carries the policy\'s nonce');
  assert.doesNotMatch(html, /127\.0\.0\.1|localhost|\{\{/);
  assert.equal(panelView.webview.options.enableScripts, true);
  assert.deepEqual(panelView.webview.options.localResourceRoots.map((u) => u.fsPath.split(path.sep).slice(-2).join('/')), ['vscode/webview', 'vscode/media', 'out/media']);
});

test('ready, the panel is given its acts, the view, the art and the lines that bring a replica of the board to where it is', async () => {
  await panelView.receive({ type: 'ready' });
  await until('the art', () => panelView.sent.some((m) => m.type === 'art'));
  const kinds = panelView.sent.map((m) => m.type);
  for (const k of ['init', 'view', 'acts', 'art', 'replica']) assert.ok(kinds.includes(k), k);
  const v = panelView.sent.find((m) => m.type === 'view').view;
  assert.equal(v.phase, 'live'); assert.equal(v.mood, 'working'); assert.equal(v.playing.act, 'holo_read'); assert.equal(Math.round(v.battery.left * 100), 64);
  assert.deepEqual(panelView.sent.find((m) => m.type === 'acts').names, ['holo_read', 'holo_delegate', 'holo_delegate_two', 'tap_hello', 'nod'], 'the board\'s own picks are not acts to play');
  assert.equal(panelView.sent.find((m) => m.type === 'art').bytes.length, 64);
  assert.deepEqual(panelView.sent.find((m) => m.type === 'replica').lines.slice(1), ['C idle 0', 'C c', 's working', 'o 2 0 0']);
});

const lastResult = () => panelView.sent.filter((m) => m.type === 'result').at(-1);
const lastAsked = () => fb.asked.at(-1);

test('every action from the panel goes through the host, and says what happened in words', async () => {
  await panelView.receive({ type: 'do', id: 1, action: 'clock', arg: true });
  assert.deepEqual(lastAsked(), ['POST', '/board', 'C on']);
  assert.match(lastResult().message, /^clock on, \d\d:\d\d$/); assert.equal(lastResult().id, 1);
  await panelView.receive({ type: 'do', id: 2, action: 'nap' });
  assert.deepEqual(lastAsked(), ['POST', '/nap', '']);
  await panelView.receive({ type: 'do', id: 3, action: 'wake' });
  assert.deepEqual(lastAsked(), ['POST', '/wake', '']);
  await panelView.receive({ type: 'do', id: 4, action: 'play', arg: 'holo_delegate' });
  assert.deepEqual(lastAsked(), ['POST', '/play', 'holo_delegate']);
  assert.match(lastResult().message, /^holo_delegate played, \d\d:\d\d$/);
  await panelView.receive({ type: 'do', id: 5, action: 'play', arg: 'no_such' });
  assert.equal(lastResult().ok, false); assert.equal(lastResult().message, "There's no act called no_such in its art.");
  await panelView.receive({ type: 'do', id: 6, action: 'setting', arg: { key: 'tap_g', value: 0.2 } });
  assert.deepEqual(lastAsked(), ['POST', '/settings', '{"tap_g":0.2}']);
  assert.equal(lastResult().message, 'tap sensitivity saved');
  await panelView.receive({ type: 'do', id: 7, action: 'nothing_it_knows' });
  assert.equal(lastResult().ok, false);
  await panelView.receive({ type: 'tell', id: 8, what: 'saves', on: false });
  assert.equal(F.config['deskSage.tell.saves'], false);
  assert.equal(lastResult().message, "the editor doesn't tell Sage about saves");
});

test('a box of the editor is always answered, written or not, and a view after it carries what was written', async () => {
  const get = F.fake.workspace.getConfiguration;
  F.fake.workspace.getConfiguration = (section) => ({ ...get(section), update: async () => { throw new Error('settings.json could not be written'); } });
  try {
    await panelView.receive({ type: 'tell', id: 30, what: 'git', on: false });
    assert.equal(lastResult().id, 30); assert.equal(lastResult().ok, false);
    assert.equal(lastResult().message, "Couldn't save it in your settings: settings.json could not be written");
  } finally { F.fake.workspace.getConfiguration = get; }
  await panelView.receive({ type: 'tell', id: 31, what: 'errors', on: false });
  assert.equal(lastResult().ok, true);
  const at = panelView.sent.findIndex((m) => m.type === 'result' && m.id === 31);
  const later = panelView.sent.slice(at).filter((m) => m.type === 'view');
  api.panel.show();
  assert.equal(panelView.sent.filter((m) => m.type === 'view').at(-1).tells.errors, false);
  for (const v of later) assert.equal(v.tells.errors, false);
  await panelView.receive({ type: 'tell', id: 32, what: 'errors', on: true });
});

test('each box of the editor explains itself with its setting\'s own description', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8')), html = fs.readFileSync(path.join(__dirname, '..', 'webview', 'panel.html'), 'utf8');
  const unescape = (s) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  const boxes = [...html.matchAll(/<label data-tip="([^"]*)"><input type="checkbox" data-tell="(\w+)">/g)];
  assert.deepEqual(boxes.map((m) => m[2]), ['saves', 'builds', 'debugging', 'git', 'errors', 'taskStarts']);
  for (const [, tip, what] of boxes) assert.equal(unescape(tip), pkg.contributes.configuration.properties[`deskSage.tell.${what}`].description, what);
  assert.match(html, /id="tellsWhat">[^<]+never a name, code or a command\.</);
});

test('a setting is said saved only when the board took it', async () => {
  fb.refuses = ['clock_idle'];
  try {
    await panelView.receive({ type: 'do', id: 20, action: 'setting', arg: { key: 'clock_idle', value: 7 } });
    assert.equal(lastResult().ok, true);
    assert.equal(lastResult().message, "screen saver kept: the board hasn't taken it yet");
    await panelView.receive({ type: 'do', id: 21, action: 'setting', arg: { key: 'tap_g', value: 0.25 } });
    assert.equal(lastResult().message, 'tap sensitivity saved');
  } finally { fb.refuses = []; }
});

test('the readouts: switched on through the board, their lines passed on as the board says them', async () => {
  await panelView.receive({ type: 'do', id: 9, action: 'readout', arg: { kind: 'frames', on: true } });
  assert.deepEqual(lastAsked(), ['POST', '/board', 'D 1']);
  assert.equal(lastResult().message, 'frame log on');
  fb.push('readout', 'fd holo_read 60 63118');
  fb.push('replica', 'e holo_read');
  await until('the line', () => panelView.sent.some((m) => m.type === 'readout' && m.line === 'fd holo_read 60 63118'));
  await until('the replica', () => panelView.sent.some((m) => m.type === 'replica' && m.lines[0] === 'e holo_read'));
});

test('from the palette: the act picker, the clock, and a warning that says why when it fails', async () => {
  const picking = F.commands['deskSage.playAct']();
  await until('the picker', () => F.quickPicks.length);
  const qp = F.quickPicks.at(-1);
  assert.match(qp.title, /^Play an act \(5\)$/);
  const pick = qp.items.find((i) => i.label === 'holo_delegate_two');
  assert.ok(pick, 'its acts listed');
  qp.selectedItems = [pick]; qp.accept.forEach((f) => f());
  await picking;
  assert.deepEqual(lastAsked(), ['POST', '/play', 'holo_delegate_two']);
  assert.match(F.statusMessages.at(-1), /holo_delegate_two played/);
  await F.commands['deskSage.clockOff']();
  assert.deepEqual(lastAsked(), ['POST', '/board', 'C off']);
  fb.status.device = false;
  await F.commands['deskSage.clockOn']();
  assert.deepEqual(F.messages.at(-1), ['warning', "Sage didn't answer: it isn't connected. Try again when its antenna is lit."]);
  fb.status.device = true;
});

test('the status bar in each state: no board, on Wi-Fi, the clock showing, asleep', async () => {
  const it = F.items[0];
  const state = async (patch, text) => { fb.push('state', { ...fb.status, ...patch }); await until(text, () => it.text === text); };
  await state({ device: false, link: null }, '$(desk-sage) no board $(circle-slash)');
  assert.equal(it.backgroundColor.id, 'statusBarItem.warningBackground');
  assert.equal(F.contexts['deskSage.boardConnected'], false);
  await state({ device: true, link: 'wifi' }, '$(desk-sage) working $(circle-large-outline)');
  assert.equal(it.backgroundColor, undefined);
  await state({ clock: { state: 'on', look: 'c', idle: 3, time: '14:32' } }, '$(desk-sage) 14:32 $(circle-filled)');
  assert.equal(F.contexts['deskSage.clockOn'], true);
  await state({ napping: true, clock: { state: 'off' } }, '$(desk-sage) asleep $(circle-filled)');
  assert.equal(F.contexts['deskSage.napping'], true);
});

test('a decision from the mind is added to what Sage reacted to lately', async () => {
  fb.push('decision', { t: 1765030100, signal: 'tests', what: 'tests failed', act: 'work_tests_fail', source: 'editor' });
  await until('lately', () => { const v = panelView.sent.filter((m) => m.type === 'view').at(-1).view; return v.lately && v.lately[0] && v.lately[0].act === 'work_tests_fail'; });
});

test('the bridge gone: the status bar says so, the panel shows it, and actions say why', async () => {
  await fb.close(); fb = null;
  await until('gone', () => api.bridge.up === false);
  const it = F.items[0];
  assert.equal(it.text, '$(desk-sage) bridge off $(circle-slash)');
  assert.match(it.tooltip.value, /command:deskSage\.startBridge/);
  assert.equal(F.contexts['deskSage.bridgeUp'], false);
  await panelView.receive({ type: 'do', id: 10, action: 'nap' });
  assert.equal(lastResult().message, "The nap: the bridge isn't running.");
  assert.equal(panelView.sent.filter((m) => m.type === 'view').at(-1).view.phase, 'bridge-off');
});

test('a bridge older than the stream is read from its status, now and then', async () => {
  const old = await fakeBridge({ noStream: true });
  try {
    const { Bridge } = require('../bridge');
    const b = new Bridge({ port: () => old.port });
    const got = new Promise((r) => b.once('state', r));
    b.start();
    assert.equal((await got).mood, 'working');
    b.stop();
  } finally { await old.close(); }
});

test('the view of Sage: each phase, in words', () => {
  assert.equal(view({ up: false, everUp: false }).phase, 'bridge-off');
  assert.equal(view({ up: false, everUp: false }).firstRun, true);
  assert.equal(view({ up: false, everUp: true }).firstRun, false);
  assert.equal(view({ up: null, status: null }).phase, 'unknown');
  const s = { mood: 'night', device: true, link: 'usb', counts: {} };
  assert.equal(view({ up: true, status: s }).mood, 'asleep');
  assert.equal(barText(view({ up: true, status: { ...s, device: false } })), 'no board');
  assert.equal(barText(view({ up: true, status: { ...s, mood: 'working', clock: { state: 'idle', time: '--:--' } } })), 'working');
  const u = view({ up: true, status: { mood: 'idle', device: true, usage: { five_hour: { pct: 30, resets: 2e9 }, seven_day: { pct: 60, resets: 2e9 } } }, now: 1e9 });
  assert.equal(u.battery.left.toFixed(2), '0.40', 'the busier window');
  const first = view({ up: true, status: { ...s, settings: { clock_look: null, clock_idle: null, tap_g: 0.15 }, board_first: { clock_look: 'c', clock_idle: 3 } } });
  assert.deepEqual(first.boardFirst, { clock_look: 'c', clock_idle: 3 }, "the board's first values, for placeholders");
  assert.equal(first.settings.clock_idle, null, 'never filled in from them');
});

test('the manifest: every command it lists is registered and every one registered listed, its files there, its art marked', () => {
  const pkg = require('../package.json');
  const listed = pkg.contributes.commands.map((c) => c.command).sort();
  assert.deepEqual(listed, COMMANDS.slice().sort());
  assert.ok(pkg.contributes.commands.every((c) => c.category === 'Desk Sage' && !/[–—]/.test(c.title)));
  assert.equal(pkg.name, 'desk-sage'); assert.equal(pkg.displayName, 'Desk Sage'); assert.equal(pkg.publisher, 'desk-sage');
  assert.equal(pkg.license, 'SEE LICENSE IN LICENSE.md');
  const here = path.join(__dirname, '..'), exists = (f) => fs.existsSync(path.join(here, f));
  for (const f of [pkg.icon, pkg.contributes.viewsContainers.activitybar[0].icon, pkg.contributes.icons['desk-sage'].default.fontPath, 'LICENSE.md', 'LICENSE', 'media/LICENSE-ART.md',
    ...pkg.contributes.walkthroughs[0].steps.map((st) => st.media.image)]) assert.ok(exists(f), f);
  assert.equal(pkg.contributes.views.deskSage[0].id, 'deskSage.panel');
  assert.equal(pkg.contributes.views.deskSage[0].type, 'webview');
  for (const svg of ['media/activity-sage.svg', 'media/status-sage.svg']) assert.match(fs.readFileSync(path.join(here, svg), 'utf8'), /Sage's art, CC BY-NC-ND 4\.0/);
  for (const t of ['saves', 'builds', 'debugging', 'git', 'errors', 'taskStarts']) assert.ok(pkg.contributes.configuration.properties[`deskSage.tell.${t}`], t);
  assert.equal(pkg.scripts['vscode:prepublish'], 'node build/vendor.mjs');
  assert.doesNotMatch(JSON.stringify(pkg), /[–—]/);
});
