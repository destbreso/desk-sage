// What happens in the editor, told to the bridge (POST /editor) as a kind and nothing more: a save, a task or a terminal
// command ending (a build, a test or other, and whether it worked), a debug session, a commit, a push, the number of
// errors in the Problems panel. Never code, a file's name, a path, a branch, a command or its output. Each kind can be
// left untold (deskSage.tell.*).
'use strict';
const vscode = require('vscode');
const { taskKind, commandKind } = require('./kinds');

const SAVE_GAP = 1000;           // a save of many files at once is one save
const PROBLEMS_SETTLE = 3000;    // the error count is told once it has held this long: it flickers while you type
// (this window's own token, random: the bridge keeps each window's error count apart; it says nothing about the window)
const WINDOW = Math.random().toString(36).slice(2, 10) || 'w';

function startEditor(context, post) {
  const settings = () => vscode.workspace.getConfiguration('deskSage');
  const tells = (what) => settings().get(`tell.${what}`, what !== 'taskStarts');
  const on = (event, fn) => { if (typeof event === 'function') context.subscriptions.push(event(fn)); };
  const send = (what, kind, extra = {}) => { if (settings().get('enabled', true) && tells(what)) post({ kind, ...extra }); };

  // a file saved (on disk, not an output panel or an untitled buffer)
  let lastSave = 0;
  const saved = (doc) => {
    if (!doc || !doc.uri || doc.uri.scheme !== 'file' || Date.now() - lastSave < SAVE_GAP) return;
    lastSave = Date.now();
    send('saves', 'save');
  };
  on(vscode.workspace.onDidSaveTextDocument, saved);
  on(vscode.workspace.onDidSaveNotebookDocument, saved);

  // a task started and ended: a build or a test by its group or its name, read here and never sent
  on(vscode.tasks.onDidStartTaskProcess, (e) => send('taskStarts', `${taskKind(e.execution.task)}_start`));
  on(vscode.tasks.onDidEndTaskProcess, (e) => { if (typeof e.exitCode === 'number') send('builds', taskKind(e.execution.task), { ok: e.exitCode === 0 }); });

  // a debug session (the one you started, not the ones it starts inside it)
  on(vscode.debug.onDidStartDebugSession, (s) => { if (!s.parentSession) send('debugging', 'debug_start'); });
  on(vscode.debug.onDidTerminateDebugSession, (s) => { if (!s.parentSession) send('debugging', 'debug_end'); });

  // a command that ended in the terminal (shell integration): its kind and whether it worked, never the command
  on(vscode.window.onDidEndTerminalShellExecution, (e) => {
    const c = commandKind(e.execution && e.execution.commandLine && e.execution.commandLine.value, e.exitCode);
    if (c) send('builds', c.kind, { ok: c.ok });
  });

  // the errors in the Problems panel, a count once it settles
  let told = null, timer = null;
  const errors = () => vscode.languages.getDiagnostics().reduce((n, [, all]) => n + all.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length, 0);
  const problems = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { const n = errors(); if (n !== told) { told = n; send('errors', 'problems', { count: n, window: WINDOW }); } }, PROBLEMS_SETTLE);
  };
  on(vscode.languages.onDidChangeDiagnostics, problems);
  context.subscriptions.push({ dispose: () => clearTimeout(timer) });
  problems();

  // a commit and a push through VS Code's built-in git: a commit as it tells it; a push as its state shows it, the same
  // commit no longer ahead of its upstream (its API has no push event)
  const git = vscode.extensions.getExtension('vscode.git');
  if (git) Promise.resolve(git.isActive ? git.exports : git.activate()).then((exports) => {
    let api = null;
    try { api = exports && typeof exports.getAPI === 'function' ? exports.getAPI(1) : null; } catch { return; }   // (git turned off)
    if (!api) return;
    const head = (repo) => { const h = repo.state && repo.state.HEAD; return h ? { commit: h.commit, ahead: h.ahead || 0, upstream: !!h.upstream } : null; };
    const watch = (repo) => {
      on(repo.onDidCommit, () => send('git', 'commit'));
      let last = head(repo);
      on(repo.state && repo.state.onDidChange, () => {
        const now = head(repo);
        if (last && now && now.upstream && last.commit === now.commit && last.ahead > 0 && now.ahead === 0) send('git', 'push');
        last = now;
      });
    };
    (api.repositories || []).forEach(watch);
    on(api.onDidOpenRepository, watch);
  }, () => {});
}

module.exports = { startEditor };
