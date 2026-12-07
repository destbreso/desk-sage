// A fake of the vscode module, enough to run the extension in Node: events fired by name, commands, settings, the
// status bar item, the webview view, quick picks and messages, all recorded for the tests to read.
'use strict';
const Module = require('node:module');
const path = require('node:path');

const listeners = {}, commands = {}, executed = [], messages = [], statusMessages = [], items = [], providers = {}, quickPicks = [], contexts = {};
const config = { 'deskSage.port': 47823 };
const event = (name) => (fn) => { (listeners[name] ||= []).push(fn); return { dispose() {} }; };
const fire = (name, arg) => (listeners[name] || []).forEach((fn) => fn(arg));
class Uri {
  constructor(fsPath) { this.fsPath = fsPath; this.path = fsPath; this.scheme = 'file'; }
  static file(p) { return new Uri(p); }
  static joinPath(u, ...p) { return new Uri(path.join(u.fsPath, ...p)); }
  static parse(s) { const u = new Uri(s); u.scheme = s.split(':')[0]; return u; }
  toString() { return `file://${this.fsPath}`; }
}
class MarkdownString {
  constructor(v = '', icons = false) { this.value = v; this.supportThemeIcons = icons; }
  appendMarkdown(s) { this.value += s; return this; }
}
const fake = {
  Uri, MarkdownString,
  ThemeColor: class { constructor(id) { this.id = id; } },
  StatusBarAlignment: { Left: 1, Right: 2 },
  QuickPickItemKind: { Separator: -1, Default: 0 },
  ConfigurationTarget: { Global: 1 },
  DiagnosticSeverity: { Error: 0, Warning: 1 },
  env: { appRoot: '/nowhere', openExternal: async (u) => { executed.push(['openExternal', u.toString()]); return true; } },
  workspace: {
    getConfiguration: (section) => ({
      get: (k, d) => (`${section}.${k}` in config ? config[`${section}.${k}`] : d),
      update: async (k, v) => { config[`${section}.${k}`] = v; fire('config', { affectsConfiguration: (s) => `${section}.${k}`.startsWith(s) }); },
    }),
    onDidSaveTextDocument: event('save'), onDidSaveNotebookDocument: event('saveNotebook'), onDidChangeConfiguration: event('config'),
  },
  tasks: { onDidStartTaskProcess: event('taskStart'), onDidEndTaskProcess: event('taskEnd') },
  debug: { onDidStartDebugSession: event('debugStart'), onDidTerminateDebugSession: event('debugEnd') },
  languages: { getDiagnostics: () => fake.diagnostics, onDidChangeDiagnostics: event('diagnostics') },
  diagnostics: [],
  extensions: { getExtension: () => undefined },
  commands: {
    registerCommand: (id, fn) => { commands[id] = fn; return { dispose() {} }; },
    executeCommand: async (id, ...args) => { executed.push([id, ...args]); if (id === 'setContext') contexts[args[0]] = args[1]; else if (commands[id]) return commands[id](...args); return undefined; },
  },
  window: {
    onDidEndTerminalShellExecution: event('terminal'),
    createStatusBarItem: (id, align, priority) => { const it = { id, align, priority, shown: false, show() { this.shown = true; }, dispose() {} }; items.push(it); return it; },
    registerWebviewViewProvider: (id, provider) => { providers[id] = provider; return { dispose() {} }; },
    setStatusBarMessage: (text) => { statusMessages.push(text); return { dispose() {} }; },
    showWarningMessage: async (text) => { messages.push(['warning', text]); return undefined; },
    showInformationMessage: async (text) => { messages.push(['info', text]); return undefined; },
    showTextDocument: async (uri) => { executed.push(['showTextDocument', uri.fsPath]); },
    createTerminal: (o) => { const t = { o, sent: [], show() {}, sendText(s) { this.sent.push(s); } }; executed.push(['terminal', t]); return t; },
    createQuickPick: () => {
      const qp = { items: [], selectedItems: [], accept: [], hides: [], shown: false,
        onDidAccept(fn) { this.accept.push(fn); }, onDidHide(fn) { this.hides.push(fn); }, show() { this.shown = true; }, hide() { this.hides.forEach((f) => f()); }, dispose() {} };
      quickPicks.push(qp); return qp;
    },
  },
};
const load = Module._load;
Module._load = function (request, ...rest) { return request === 'vscode' ? fake : load.call(this, request, ...rest); };

/** a webview view, as VS Code gives one to the panel's provider: its html, its options and what is posted to it */
function webviewView() {
  const sent = [], handlers = [];
  return {
    sent, visible: true,
    webview: {
      options: null, html: '', cspSource: 'vscode-webview-resource:',
      asWebviewUri: (u) => ({ toString: () => `vscode-webview-resource:${u.fsPath}` }),
      postMessage: async (m) => { sent.push(m); return true; },
      onDidReceiveMessage: (fn) => { handlers.push(fn); return { dispose() {} }; },
    },
    onDidDispose: () => ({ dispose() {} }), onDidChangeVisibility: () => ({ dispose() {} }),
    receive: (m) => Promise.all(handlers.map((h) => h(m))),
  };
}
function context(extensionPath = path.join(__dirname, '..')) {
  const store = {};
  return { subscriptions: [], extensionPath, extensionUri: Uri.file(extensionPath), globalState: { get: (k, d) => (k in store ? store[k] : d), update: async (k, v) => { store[k] = v; } } };
}

module.exports = { fake, fire, listeners, commands, executed, messages, statusMessages, items, providers, quickPicks, contexts, config, webviewView, context };
