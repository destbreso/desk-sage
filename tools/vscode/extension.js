// Desk Sage in VS Code: Sage's live state, its everyday controls and its settings in a panel of the Activity Bar, its
// mood in the status bar, its commands in the Command Palette, a walkthrough for the first run; and what happens in the
// editor told to Sage as a kind of thing, never more (editor.js). Every request to the bridge on this Mac is made here,
// in the extension host (bridge.js); the panel's webview only asks this side.
'use strict';
const vscode = require('vscode');
const fs = require('node:fs');
const path = require('node:path');
const { Bridge } = require('./bridge');
const { Actions, hooksInstalled, HOME } = require('./actions');
const { Panel } = require('./panel');
const { StatusBar } = require('./statusbar');
const { register, catalogue } = require('./commands');
const { startEditor } = require('./editor');

const SEEN = 'deskSage.seenBridge';        // a bridge has answered here before (globalState): no longer a first run

function activate(context) {
  const settings = () => vscode.workspace.getConfiguration('deskSage');
  const bridge = new Bridge({ port: () => settings().get('port', 47823) });
  // (a first run: no bridge has ever answered here, and none is installed on this Mac)
  bridge.everUp = context.globalState.get(SEEN, false) || fs.existsSync(path.join(HOME, 'config.json'));
  const actions = new Actions(bridge);
  const panel = new Panel(context, { bridge, actions, catalogue: catalogue(context.extensionPath) });
  context.subscriptions.push(vscode.window.registerWebviewViewProvider('deskSage.panel', panel));
  const bar = new StatusBar();
  context.subscriptions.push(bar);
  register(context, { bridge, actions, panel });
  startEditor(context, (message) => bridge.ask('POST', '/editor', message));

  // the context keys the commands' menus and the walkthrough's steps read
  const keys = {};
  const key = (k, v) => { if (keys[k] !== v) { keys[k] = v; vscode.commands.executeCommand('setContext', `deskSage.${k}`, v); } };
  const refresh = () => {
    const v = bar.update({ status: bridge.status, up: bridge.up, everUp: bridge.everUp });
    key('bridgeUp', bridge.up === true);
    key('boardConnected', v.phase === 'live');
    key('clockOn', !!(v.clock && v.clock.on));
    key('napping', !!v.napping);
    key('mind', !!(v.mind && v.mind.ready));
    key('hooksInstalled', hooksInstalled());
    panel.show();
  };
  bridge.on('state', refresh);
  bridge.on('up', (up) => {
    if (up) { panel.art = null; if (!context.globalState.get(SEEN)) context.globalState.update(SEEN, true); }
    refresh();
  });
  bridge.on('decision', (d) => {
    if (bridge.status) bridge.status.decisions = [...(bridge.status.decisions || []), d].slice(-20);
    refresh();
  });
  bridge.on('readout', (line) => panel.readoutLine(line));
  bridge.on('replica', (line) => panel.replica(line));
  context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((e) => {
    if (e.affectsConfiguration('deskSage.port')) { bridge.stop(); bridge.start(); }
    if (e.affectsConfiguration('deskSage')) refresh();
  }));
  context.subscriptions.push({ dispose: () => bridge.stop() });
  bridge.start();
  refresh();
  return { bridge, panel, actions };
}

function deactivate() {}

module.exports = { activate, deactivate };
