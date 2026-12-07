// Everything the panel, the Command Palette and the status bar's hover can ask of Sage, each answering
// { ok, message } in plain words: what happened, or why not and what to do. Shared, so a nap is the same nap wherever
// it is asked for.
'use strict';
const vscode = require('vscode');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { execFile } = require('node:child_process');

const HOME = process.env.DESKBUDDY_HOME || path.join(os.homedir(), '.desk-buddy');
const LABEL = 'com.deskbuddy.bridge';                  // the bridge's login item (tools/install_bridge.sh)
const at = () => new Date().toTimeString().slice(0, 5);

/** why a request failed, in words: the bridge's own answer when it gave one */
function why(r, what) {
  if (r.status === 0) return `${what}: ${r.text}.`;
  if (r.status === 503) return "Sage didn't answer: it isn't connected. Try again when its antenna is lit.";
  if (r.status === 504) return "Sage didn't answer in time. It may be busy; try again in a moment.";
  if (r.status === 404) return `${what}: this bridge doesn't know how yet. Update it (tools/install_bridge.sh).`;
  const said = (r.text || '').trim();
  return `${what}: ${said && said.length < 120 ? said : `the bridge answered ${r.status}`}.`;
}

class Actions {
  constructor(bridge) { this.bridge = bridge; }

  async clock(on) {
    const r = await this.bridge.board(on ? 'C on' : 'C off');
    if (!r.ok) return { ok: false, message: why(r, 'The clock') };
    // (the board's own answer: "ok clock=on look=c idle=3 time=14:32")
    const state = (r.text.match(/clock=(\w+)/) || [])[1];
    return { ok: true, message: `clock ${state === 'off' ? 'off' : 'on'}, ${at()}` };
  }

  async nap() { const r = await this.bridge.nap(); return r.ok ? { ok: true, message: `asleep, until a touch or a move wakes it` } : { ok: false, message: why(r, 'The nap') }; }
  async wake() { const r = await this.bridge.wake(); return r.ok ? { ok: true, message: `awake, ${at()}` } : { ok: false, message: why(r, 'Waking it') }; }

  async play(act) {
    if (!act) return { ok: false, message: 'Choose an act first.' };
    const r = await this.bridge.play(act);
    return r.ok ? { ok: true, message: `${act} played, ${at()}` } : { ok: false, message: r.status === 404 ? `There's no act called ${act} in its art.` : why(r, act) };
  }

  /** the turn report (M) or the frame log (D), on or off */
  async readout(kind, on) {
    const r = await this.bridge.board(`${kind === 'turns' ? 'M' : 'D'} ${on ? 1 : 0}`);
    return r.ok ? { ok: true, message: `${kind === 'turns' ? 'turn report' : 'frame log'} ${on ? 'on' : 'off'}` } : { ok: false, message: why(r, kind === 'turns' ? 'The turn report' : 'The frame log') };
  }

  async setting(key, value) {
    const r = await this.bridge.settings({ [key]: value });
    const words = { clock_look: 'clock look', clock_idle: 'screen saver', tap_g: 'tap sensitivity', mind: 'the mind', slack_vip_minutes: 'Slack letters' }[key] || key;
    if (!r.ok) return { ok: false, message: why(r, `Saving ${words}`) };
    // the board's own settings come back as the board took them: the same, or kept for when it takes them
    const board = key === 'clock_look' || key === 'clock_idle' || key === 'tap_g';
    const said = r.json ? r.json[key] : undefined;
    const took = !board || (key === 'tap_g' ? typeof said === 'number' && Math.round(said * 100) === Math.round(value * 100) : said === value);
    return { ok: true, message: took ? `${words} saved` : `${words} kept: the board hasn't taken it yet`, settings: r.json };
  }

  /** the bridge's login item, started again (it is installed once, by tools/install_bridge.sh) */
  startBridge() {
    return new Promise((resolve) => {
      if (typeof process.getuid !== 'function') return resolve({ ok: false, message: 'The bridge runs on a Mac.' });
      execFile('launchctl', ['kickstart', '-k', `gui/${process.getuid()}/${LABEL}`], { timeout: 8000 }, (err) =>
        resolve(err ? { ok: false, message: "The bridge isn't installed as a login item yet. Get Started shows how." } : { ok: true, message: 'starting the bridge' }));
    });
  }

  async showLog() {
    const file = path.join(HOME, 'bridge.log');
    if (!fs.existsSync(file)) return { ok: false, message: "There's no log yet: the bridge hasn't run on this Mac." };
    await vscode.window.showTextDocument(vscode.Uri.file(file), { preview: true, preserveFocus: false });
    return { ok: true, message: 'the log is open' };
  }
}

/** Where this repository's checkout is, as the bridge's install recorded it (its mind runs from there), or null. */
function checkout() {
  try {
    const cfg = JSON.parse(fs.readFileSync(path.join(HOME, 'config.json'), 'utf8'));
    const mind = typeof cfg.mind === 'string' ? cfg.mind : null;
    if (mind && mind.endsWith(path.join('mind', 'sage-mind.mjs'))) return path.dirname(path.dirname(mind));
  } catch { /* not installed yet */ }
  const set = vscode.workspace.getConfiguration('deskSage').get('checkout');
  return set && fs.existsSync(path.join(set, 'tools', 'buddy_bridge.py')) ? set : null;
}

/** Whether Claude Code's settings post to the bridge (tools/install_hooks.py's mark). */
function hooksInstalled() {
  try { return fs.readFileSync(path.join(os.homedir(), '.claude', 'settings.json'), 'utf8').includes('127.0.0.1:47823/'); } catch { return false; }
}

module.exports = { Actions, why, checkout, hooksInstalled, HOME };
