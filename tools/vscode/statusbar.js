// Sage in the status bar: its own glyph, its mood (or the time while the clock shows) and a mark for the link, filled
// by USB, a ring on Wi-Fi, struck with no board; VS Code's warning colour when Sage can't be reached. Hovered, a short
// summary and the everyday actions as links; a click opens the panel.
'use strict';
const vscode = require('vscode');
const { view, barText, linkWords } = require('./model');

const MARK = { usb: '$(circle-filled)', emulator: '$(circle-filled)', wifi: '$(circle-large-outline)' };
const LINKS = ['deskSage.openPanel', 'deskSage.nap', 'deskSage.wake', 'deskSage.clockOn', 'deskSage.clockOff', 'deskSage.playAct', 'deskSage.startBridge', 'deskSage.getStarted'];

class StatusBar {
  constructor() {
    this.item = vscode.window.createStatusBarItem('deskSage.status', vscode.StatusBarAlignment.Right, 100);
    this.item.name = 'Desk Sage';
    this.item.command = 'deskSage.openPanel';
  }

  update({ status, up, everUp }) {
    const v = view({ status, up, everUp }), it = this.item;
    const away = v.phase !== 'live';
    it.text = `$(desk-sage) ${barText(v)} ${away ? '$(circle-slash)' : MARK[v.link] || '$(circle-filled)'}`;
    it.backgroundColor = away ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined;
    it.accessibilityInformation = { label: `Desk Sage: ${barText(v)}${away ? '' : `, connected by ${linkWords(v)}`}`, role: 'button' };
    const md = new vscode.MarkdownString(undefined, true);
    md.isTrusted = { enabledCommands: LINKS };
    md.appendMarkdown('**Desk Sage**\n\n');
    if (v.phase === 'bridge-off' || v.phase === 'unknown') {
      md.appendMarkdown("The bridge isn't running. Sage carries on by itself, but it can't hear Claude Code or this editor.\n\n");
      md.appendMarkdown(v.firstRun ? '[Get started](command:deskSage.getStarted)' : '[Start the bridge](command:deskSage.startBridge) · [Open panel](command:deskSage.openPanel)');
    } else if (v.phase === 'no-board') {
      md.appendMarkdown("Sage isn't connected. Plug it in by USB, or wait a moment for it on Wi-Fi.\n\n[Open panel](command:deskSage.openPanel)");
    } else {
      const rows = [['mood', `${v.mood}${v.sessions ? `, ${v.sessions} session${v.sessions > 1 ? 's' : ''}` : ''}`], ['showing', v.playing ? v.playing.act : 'its loop'],
        ['link', linkWords(v)], ['battery', v.battery ? `${Math.round(v.battery.left * 100)}%` : 'not known']];
      md.appendMarkdown(rows.map(([k, val]) => `${k}: ${val}`).join('  \n') + '\n\n');
      const clock = v.clock && v.clock.on ? '[Clock off](command:deskSage.clockOff)' : '[Clock on](command:deskSage.clockOn)';
      md.appendMarkdown(`[Open panel](command:deskSage.openPanel) · ${v.napping ? '[Wake](command:deskSage.wake)' : '[Nap](command:deskSage.nap)'} · ${clock} · [Play an act...](command:deskSage.playAct)`);
    }
    it.tooltip = md;
    it.show();
    return v;
  }

  dispose() { this.item.dispose(); }
}

module.exports = { StatusBar };
