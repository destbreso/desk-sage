// What the editor tells the bridge (editor.js), against a fake VS Code: what each thing that happens sends, that no
// message ever carries more than a kind, ok, a count and the window's token (every name here holds "secret"), and
// that each kind can be left untold.
//   node --test tools/vscode/test/*.test.js
'use strict';
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const F = require('./fake-vscode');

const repo = { onDidCommit: (fn) => { (F.listeners.commit ||= []).push(fn); }, state: { HEAD: { name: 'secret-branch', commit: 'c1', ahead: 2, upstream: { name: 'origin/secret-branch' } }, onDidChange: (fn) => { (F.listeners.repo ||= []).push(fn); } } };
F.fake.extensions.getExtension = (id) => (id === 'vscode.git' ? { isActive: true, exports: { getAPI: () => ({ repositories: [repo], onDidOpenRepository: () => ({ dispose() {} }) }) } } : undefined);
mock.timers.enable({ apis: ['setTimeout'] });
const { startEditor } = require('../editor.js');
const sent = [], everything = [];
const take = () => sent.splice(0);
const file = (p) => ({ uri: { scheme: 'file', fsPath: p, path: p } });

test('the editor starts telling, the error count it starts with first', async () => {
  startEditor(F.context(), (m) => { sent.push(m); everything.push(JSON.stringify(m)); });
  await new Promise((r) => setImmediate(r));                     // (the built-in git's API comes a moment later)
  mock.timers.tick(3000);
  assert.equal(take()[0].kind, 'problems');
});

test('a save, once for many at once, and only of a file', () => {
  F.fire('save', file('/secret/a.js')); F.fire('save', file('/secret/b.js')); F.fire('save', { uri: { scheme: 'output', path: 'secret' } });
  assert.deepEqual(take(), [{ kind: 'save' }]);
});

test('a task: a build or a test by its group or its name, ended with whether it worked; its start only when asked for', () => {
  F.fire('taskStart', { execution: { task: { name: 'secret thing', group: { id: 'build' } } } });
  F.fire('taskEnd', { execution: { task: { name: 'secret thing', group: { id: 'build' } } }, exitCode: 2 });
  F.fire('taskEnd', { execution: { task: { name: 'run the secret tests' } }, exitCode: 0 });
  F.fire('taskEnd', { execution: { task: { name: 'secret watch' } }, exitCode: 1 });
  F.fire('taskEnd', { execution: { task: { name: 'secret' } }, exitCode: undefined });
  assert.deepEqual(take(), [{ kind: 'build', ok: false }, { kind: 'test', ok: true }, { kind: 'task', ok: false }]);
  F.config['deskSage.tell.taskStarts'] = true;
  F.fire('taskStart', { execution: { task: { name: 'run the secret tests' } } });
  assert.deepEqual(take(), [{ kind: 'test_start' }]);
  delete F.config['deskSage.tell.taskStarts'];
});

test('a debug session you started, not the ones inside it', () => {
  F.fire('debugStart', { name: 'secret', parentSession: undefined }); F.fire('debugStart', { name: 'secret child', parentSession: {} });
  F.fire('debugEnd', { name: 'secret child', parentSession: {} }); F.fire('debugEnd', { name: 'secret', parentSession: undefined });
  assert.deepEqual(take(), [{ kind: 'debug_start' }, { kind: 'debug_end' }]);
});

test('a terminal command: its kind and whether it worked, never the command', () => {
  const ran = (value, exitCode) => F.fire('terminal', { execution: { commandLine: { value } }, exitCode });
  ran('npm test -- /secret/spec', 1); ran('cargo build --bin secret', 0); ran('grep -rn secret .', 1); ran('make secret', 2); ran('sleep 99 # secret', 130); ran('secret', undefined);
  assert.deepEqual(take(), [{ kind: 'test', ok: false }, { kind: 'build', ok: true }, { kind: 'command', ok: true }, { kind: 'command', ok: false }]);
});

test('the errors in the Problems panel: a count once it settles, only when it changes', () => {
  const at = (n) => Array.from({ length: n }, () => ({ severity: 0, message: 'secret' }));
  F.fake.diagnostics = [[{ path: '/secret/a.js' }, [...at(2), { severity: 1, message: 'secret warning' }]]];
  F.fire('diagnostics'); mock.timers.tick(1000);
  F.fake.diagnostics = [[{ path: '/secret/a.js' }, at(3)]];
  F.fire('diagnostics'); mock.timers.tick(3000);
  F.fire('diagnostics'); mock.timers.tick(3000);
  F.fake.diagnostics = []; F.fire('diagnostics'); mock.timers.tick(3000);
  const told = take();
  assert.deepEqual(told.map((m) => m.count), [3, 0]);
  assert.ok(told.every((m) => m.kind === 'problems' && /^[a-z0-9]{1,16}$/.test(m.window)));
});

test('a commit through VS Code, and a push as git\'s state shows it', () => {
  F.fire('commit');
  repo.state.HEAD = { ...repo.state.HEAD, ahead: 0 }; F.fire('repo');
  repo.state.HEAD = { ...repo.state.HEAD, commit: 'c2', ahead: 1 }; F.fire('repo');
  repo.state.HEAD = { ...repo.state.HEAD, commit: 'c3', ahead: 0 }; F.fire('repo');
  assert.deepEqual(take(), [{ kind: 'commit' }, { kind: 'push' }]);
});

test('each kind can be left untold, and all of it turned off', () => {
  F.config['deskSage.tell.saves'] = false;
  F.fire('save', file('/secret/c.js'));
  assert.deepEqual(take(), []);
  F.config['deskSage.tell.saves'] = true; F.config['deskSage.enabled'] = false;
  F.fire('debugStart', { parentSession: undefined });
  assert.deepEqual(take(), []);
  delete F.config['deskSage.tell.saves']; delete F.config['deskSage.enabled'];
});

test('no message ever carries more than a kind, ok, a count and the window\'s token', () => {
  assert.ok(everything.length >= 15, `${everything.length} messages`);
  for (const body of everything) {
    assert.ok(!body.includes('secret'), body);
    assert.ok(Object.keys(JSON.parse(body)).every((k) => ['kind', 'ok', 'count', 'window'].includes(k)), body);
  }
});
