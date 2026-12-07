// The extension against a fake vscode module: what each thing that happens in the editor sends to the bridge, and that
// no message ever carries more than a kind, ok, a count and the window's token (every name here holds "secret").
//   node --test tools/vscode/test/*.test.js
'use strict';
const { test, mock } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const http = require('node:http');

const listeners = {};
const event = (name) => (fn) => { (listeners[name] ||= []).push(fn); return { dispose() {} }; };
const fire = (name, arg) => (listeners[name] || []).forEach((fn) => fn(arg));
let diagnostics = [];
const repo = { onDidCommit: event('commit'), state: { HEAD: { name: 'secret-branch', commit: 'c1', ahead: 2, upstream: { name: 'origin/secret-branch' } }, onDidChange: event('repo') } };
const fake = {
  workspace: { getConfiguration: () => ({ get: (_k, d) => d }), onDidSaveTextDocument: event('save'), onDidSaveNotebookDocument: event('saveNotebook') },
  tasks: { onDidStartTaskProcess: event('taskStart'), onDidEndTaskProcess: event('taskEnd') },
  debug: { onDidStartDebugSession: event('debugStart'), onDidTerminateDebugSession: event('debugEnd') },
  window: { onDidEndTerminalShellExecution: event('terminal') },
  languages: { getDiagnostics: () => diagnostics, onDidChangeDiagnostics: event('diagnostics') },
  DiagnosticSeverity: { Error: 0, Warning: 1 },
  extensions: { getExtension: (id) => (id === 'vscode.git' ? { isActive: true, exports: { getAPI: () => ({ repositories: [repo], onDidOpenRepository: event('openRepo') }) } } : undefined) },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? fake : load.call(this, request, ...rest); };

const sent = [], everything = [];
http.request = (opts) => {
  const req = { on() { return req; }, destroy() {}, end(body) { sent.push({ opts, body: JSON.parse(body) }); everything.push(body); } };
  return req;
};
const take = () => sent.splice(0).map((s) => s.body);

mock.timers.enable({ apis: ['setTimeout'] });
const { activate } = require('../extension.js');
const file = (path) => ({ uri: { scheme: 'file', fsPath: path, path } });

test('the extension activates and tells the bridge on this Mac only, at /editor', async () => {
  activate({ subscriptions: [] });
  await new Promise((r) => setImmediate(r));                     // (the built-in git's API comes a moment later)
  mock.timers.tick(3000);
  assert.deepEqual(sent.map((s) => [s.opts.host, s.opts.port, s.opts.path, s.opts.method]), [['127.0.0.1', 47823, '/editor', 'POST']]);
  assert.equal(take()[0].kind, 'problems', 'the error count it starts with');
});

test('a save, once for many at once, and only of a file', () => {
  fire('save', file('/secret/a.js'));
  fire('save', file('/secret/b.js'));
  fire('save', { uri: { scheme: 'output', path: 'secret' } });
  assert.deepEqual(take(), [{ kind: 'save' }]);
});

test('a task: a build or a test by its group or its name, started and ended with whether it worked', () => {
  fire('taskStart', { execution: { task: { name: 'secret thing', group: { id: 'build' } } } });
  fire('taskEnd', { execution: { task: { name: 'secret thing', group: { id: 'build' } } }, exitCode: 2 });
  fire('taskStart', { execution: { task: { name: 'run the secret tests' } } });
  fire('taskEnd', { execution: { task: { name: 'run the secret tests' } }, exitCode: 0 });
  fire('taskEnd', { execution: { task: { name: 'secret watch' } }, exitCode: 1 });
  fire('taskEnd', { execution: { task: { name: 'secret' } }, exitCode: undefined });
  assert.deepEqual(take(), [{ kind: 'build_start' }, { kind: 'build', ok: false }, { kind: 'test_start' }, { kind: 'test', ok: true }, { kind: 'task', ok: false }]);
});

test('a debug session you started, not the ones inside it', () => {
  fire('debugStart', { name: 'secret', parentSession: undefined });
  fire('debugStart', { name: 'secret child', parentSession: {} });
  fire('debugEnd', { name: 'secret child', parentSession: {} });
  fire('debugEnd', { name: 'secret', parentSession: undefined });
  assert.deepEqual(take(), [{ kind: 'debug_start' }, { kind: 'debug_end' }]);
});

test('a terminal command: its kind and whether it worked, never the command', () => {
  const ran = (value, exitCode) => fire('terminal', { execution: { commandLine: { value } }, exitCode });
  ran('npm test -- /secret/spec', 1);
  ran('cargo build --bin secret', 0);
  ran('grep -rn secret .', 1);                                   // nothing found is an answer
  ran('make secret', 2);
  ran('sleep 99 # secret', 130);                                 // stopped with Ctrl-C: no failure of its own
  ran('secret', undefined);
  assert.deepEqual(take(), [{ kind: 'test', ok: false }, { kind: 'build', ok: true }, { kind: 'command', ok: true }, { kind: 'command', ok: false }]);
});

test('the errors in the Problems panel: a count once it settles, only when it changes', () => {
  const at = (n) => Array.from({ length: n }, () => ({ severity: 0, message: 'secret' }));
  diagnostics = [[{ path: '/secret/a.js' }, [...at(2), { severity: 1, message: 'secret warning' }]]];
  fire('diagnostics');
  mock.timers.tick(1000);
  diagnostics = [[{ path: '/secret/a.js' }, at(3)]];
  fire('diagnostics');
  mock.timers.tick(3000);
  fire('diagnostics');
  mock.timers.tick(3000);
  diagnostics = [];
  fire('diagnostics');
  mock.timers.tick(3000);
  const told = take();
  assert.deepEqual(told.map((m) => m.count), [3, 0]);
  assert.ok(told.every((m) => m.kind === 'problems' && /^[a-z0-9]{1,16}$/.test(m.window)));
});

test('a commit through VS Code, and a push as git\'s state shows it', () => {
  fire('commit');
  repo.state.HEAD = { ...repo.state.HEAD, ahead: 0 };                // the same commit, no longer ahead: pushed
  fire('repo');
  repo.state.HEAD = { ...repo.state.HEAD, commit: 'c2', ahead: 1 };  // a new commit
  fire('repo');
  repo.state.HEAD = { ...repo.state.HEAD, commit: 'c3', ahead: 0 };  // another commit, not ahead: a reset or a pull, no push
  fire('repo');
  assert.deepEqual(take(), [{ kind: 'commit' }, { kind: 'push' }]);
});

test('no message ever carries more than a kind, ok, a count and the window\'s token', () => {
  assert.ok(everything.length >= 17, `${everything.length} messages`);
  for (const body of everything) {
    assert.ok(!body.includes('secret'), body);
    assert.ok(Object.keys(JSON.parse(body)).every((k) => ['kind', 'ok', 'count', 'window'].includes(k)), body);
  }
  const { readFileSync } = require('node:fs');
  const src = readFileSync(require.resolve('../extension.js'), 'utf8');
  assert.deepEqual([...src.matchAll(/send\('([a-z_]+)'/g)].map((m) => m[1]).sort(), ['commit', 'debug_end', 'debug_start', 'problems', 'push', 'save']);
});
