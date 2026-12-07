// The Command Palette's Desk Sage commands, and the act picker: the art's acts filtered as you type, each with what it
// is for (the mind's own words), the ones played lately first. From the palette, an action's answer is a short message
// in the status bar, or a warning that says why not.
'use strict';
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const { checkout } = require('./actions');

const PLAYED = 'deskSage.played';          // the acts played from here lately (globalState), newest first

/** what each act is for, from the mind's table (webview/acts.json, written at packaging), or {} */
function catalogue(root) {
  try { return JSON.parse(fs.readFileSync(path.join(root, 'webview', 'acts.json'), 'utf8')); } catch { return {}; }
}

function register(context, { bridge, actions, panel }) {
  const acts = catalogue(context.extensionPath);
  const say = (r) => {
    if (r.ok) vscode.window.setStatusBarMessage(`$(desk-sage) ${r.message}`, 4000);
    else vscode.window.showWarningMessage(r.message);
    return r;
  };
  const cmd = (id, fn) => context.subscriptions.push(vscode.commands.registerCommand(id, fn));
  const focus = () => vscode.commands.executeCommand('deskSage.panel.focus');

  async function pickAct() {
    const r = await bridge.acts();
    if (!r.ok || !Array.isArray(r.json)) return say({ ok: false, message: r.status === 0 ? "The bridge isn't running, so Sage's acts can't be listed." : "The bridge didn't list Sage's acts." });
    const names = r.json.filter((a) => a !== 'tap' && a !== 'fidget' && a !== 'balance');
    const played = context.globalState.get(PLAYED, []).filter((a) => names.includes(a));
    const item = (a) => ({ label: a, description: (acts[a] || [])[0] || '', detail: (acts[a] || []).slice(1, 3).join(', ') || undefined });
    const qp = vscode.window.createQuickPick();
    qp.title = `Play an act (${names.length})`;
    qp.placeholder = 'Type to find an act by its name or what it is for';
    qp.matchOnDescription = true; qp.matchOnDetail = true;
    qp.items = [...(played.length ? [{ label: 'played lately', kind: vscode.QuickPickItemKind.Separator }, ...played.map(item), { label: 'all of them', kind: vscode.QuickPickItemKind.Separator }] : []),
      ...names.filter((a) => !played.includes(a)).sort().map(item)];
    const chosen = await new Promise((resolve) => {
      qp.onDidAccept(() => { resolve(qp.selectedItems[0]); qp.hide(); });
      qp.onDidHide(() => resolve(undefined));
      qp.show();
    });
    qp.dispose();
    if (!chosen) return undefined;
    await context.globalState.update(PLAYED, [chosen.label, ...played.filter((a) => a !== chosen.label)].slice(0, 5));
    return say(await actions.play(chosen.label));
  }

  cmd('deskSage.openPanel', focus);
  cmd('deskSage.playAct', pickAct);
  cmd('deskSage.clockOn', async () => say(await actions.clock(true)));
  cmd('deskSage.clockOff', async () => say(await actions.clock(false)));
  cmd('deskSage.nap', async () => say(await actions.nap()));
  cmd('deskSage.wake', async () => say(await actions.wake()));
  cmd('deskSage.turnReport', async () => { await focus(); panel.readout('turns', true); });
  cmd('deskSage.frameLog', async () => { await focus(); panel.readout('frames', true); });
  cmd('deskSage.mindOff', async () => say(await actions.setting('mind', false)));
  cmd('deskSage.mindOn', async () => say(await actions.setting('mind', true)));
  cmd('deskSage.showLog', async () => { const r = await actions.showLog(); if (!r.ok) say(r); });
  cmd('deskSage.openSettings', () => vscode.commands.executeCommand('workbench.action.openSettings', '@ext:desk-sage.desk-sage'));
  cmd('deskSage.getStarted', () => vscode.commands.executeCommand('workbench.action.openWalkthrough', 'desk-sage.desk-sage#start', false));
  cmd('deskSage.startBridge', async () => say(await actions.startBridge()));

  // the walkthrough's steps: each runs in a terminal of its own, where you see it work and answer it
  const inTerminal = (what, line) => {
    const root = checkout();
    if (!root) return vscode.window.showWarningMessage(`${what} runs from your checkout of desk-sage. Set deskSage.checkout to it first.`, 'Open Settings')
      .then((b) => b && vscode.commands.executeCommand('workbench.action.openSettings', 'deskSage.checkout'));
    const t = vscode.window.createTerminal({ name: 'Desk Sage', cwd: root });
    t.show(); t.sendText(line);
    return undefined;
  };
  cmd('deskSage.installBridge', () => inTerminal('Installing the bridge', 'tools/install_bridge.sh'));
  cmd('deskSage.installHooks', () => inTerminal('Adding the hooks', 'python3 tools/install_hooks.py'));
  cmd('deskSage.openEmulator', async () => {
    const r = await bridge.ask('GET', '/emulator/');
    if (r.ok) return vscode.env.openExternal(vscode.Uri.parse('http://127.0.0.1:47823/emulator/'));
    return vscode.window.showInformationMessage(r.status === 0 ? "The bridge isn't running yet." : 'The emulator is served by a bridge started with --emulator: python3 tools/buddy_bridge.py --emulator, from your checkout.');
  });
  return { pickAct };
}

module.exports = { register, catalogue };
