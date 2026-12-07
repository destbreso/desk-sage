// The Desk Sage panel in the Activity Bar: a webview showing Sage's live state, the everyday controls and the settings.
// The webview never speaks to the bridge (its requests would carry a webview's origin, which the bridge refuses): it
// asks this side, which does it and answers. It loads nothing but this extension's files and VS Code's own codicons,
// under a content security policy that allows nothing else.
'use strict';
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { view } = require('./model');

const TELLS = ['saves', 'builds', 'debugging', 'git', 'errors', 'taskStarts'];
// (what a replica of the board takes to look as the board does now; its own screen saver stays off, as the real
// board's clock is followed instead)
function resync(status, now = new Date()) {
  const s = status || {}, c = s.counts || {}, lines = [`h ${now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds()}`, 'C idle 0'];
  if (s.clock && /^[abc]$/.test(s.clock.look || '')) lines.push(`C ${s.clock.look}`);
  lines.push(`s ${s.sent || s.mood || 'idle'}`, `o ${c.working || 0} ${c.alert || 0} ${c.unseen || 0}`);
  if (s.clock && (s.clock.state === 'on' || s.clock.state === 'idle')) lines.push('C on');
  return lines;
}

class Panel {
  constructor(context, { bridge, actions, catalogue }) {
    this.context = context; this.bridge = bridge; this.actions = actions; this.catalogue = catalogue;
    this.view = null; this.art = null; this.readouts = { turns: false, frames: false };
  }

  resolveWebviewView(webviewView) {
    this.view = webviewView;
    const ext = this.context.extensionUri, codicons = vscode.Uri.file(path.join(vscode.env.appRoot || '', 'out', 'media'));
    webviewView.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.joinPath(ext, 'webview'), vscode.Uri.joinPath(ext, 'media'), codicons] };
    webviewView.webview.html = this.html(webviewView.webview, codicons);
    webviewView.webview.onDidReceiveMessage((m) => this.received(m));
    webviewView.onDidDispose(() => { if (this.view === webviewView) this.view = null; });
  }

  html(webview, codicons) {
    const nonce = crypto.randomBytes(16).toString('base64');
    const uri = (...p) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, ...p)).toString();
    const codicon = fs.existsSync(path.join(codicons.fsPath, 'codicon.ttf')) ? webview.asWebviewUri(vscode.Uri.joinPath(codicons, 'codicon.ttf')).toString() : '';
    const emulator = fs.existsSync(path.join(this.context.extensionPath, 'webview', 'emulator', 'board.mjs')) ? uri('webview', 'emulator') : '';
    const page = fs.readFileSync(path.join(this.context.extensionPath, 'webview', 'panel.html'), 'utf8');
    return page.replace(/\{\{(\w+)\}\}/g, (_, k) => ({
      csp: [`default-src 'none'`, `img-src ${webview.cspSource} data:`, `font-src ${webview.cspSource}`, `style-src ${webview.cspSource} 'nonce-${nonce}'`,
        `script-src 'nonce-${nonce}' ${webview.cspSource}`].join('; '),
      nonce, css: uri('webview', 'panel.css'), script: uri('webview', 'panel.js'), codicon, emulator, silhouette: uri('media', 'activity-sage.svg'),
    })[k] ?? '');
  }

  post(m) { if (this.view) this.view.webview.postMessage(m); }

  /** the state to show: the view, the editor's settings, and whether the readouts are on */
  show() {
    const settings = vscode.workspace.getConfiguration('deskSage');
    this.post({ type: 'view', view: view({ status: this.bridge.status, up: this.bridge.up, everUp: this.bridge.everUp }),
      tells: Object.fromEntries(TELLS.map((t) => [t, settings.get(`tell.${t}`, t !== 'taskStarts')])), readouts: this.readouts });
  }

  async sendArt() {
    // (fetched once while the bridge stays up; a bridge started again may hold another art)
    if (!this.art) {
      const r = await this.bridge.art();
      if (r.ok && r.raw && r.raw.length > 16) this.art = r.raw;
    }
    if (this.art) {
      const bytes = new Uint8Array(this.art);
      this.post({ type: 'art', bytes }); this.post({ type: 'replica', lines: resync(this.bridge.status) });
    } else this.post({ type: 'art', bytes: null });
  }

  async received(m) {
    if (!m || typeof m !== 'object') return;
    if (m.type === 'ready') {
      this.post({ type: 'init', acts: this.catalogue });
      this.show();
      const r = await this.bridge.acts();
      if (r.ok && Array.isArray(r.json)) this.post({ type: 'acts', names: r.json.filter((a) => a !== 'tap' && a !== 'fidget' && a !== 'balance') });
      return this.sendArt();
    }
    if (m.type === 'tell' && TELLS.includes(m.what)) {
      const what = { saves: 'saves', builds: 'builds and tests', debugging: 'debugging', git: 'commits and pushes', errors: 'errors', taskStarts: 'tasks starting' }[m.what];
      // (the panel keeps the box as it was set until this answer, so it always comes, written or not)
      try {
        await vscode.workspace.getConfiguration('deskSage').update(`tell.${m.what}`, !!m.on, vscode.ConfigurationTarget.Global);
      } catch (e) {
        return this.post({ type: 'result', id: m.id, ok: false, message: `Couldn't save it in your settings: ${(e && e.message) || e}` });
      }
      return this.post({ type: 'result', id: m.id, ok: true, message: `the editor ${m.on ? 'tells' : "doesn't tell"} Sage about ${what}` });
    }
    if (m.type === 'command' && /^deskSage\.[A-Za-z]+$|^workbench\.action\.openSettings$/.test(m.command || '')) return vscode.commands.executeCommand(m.command, ...(m.args || []));
    if (m.type !== 'do') return undefined;
    const a = this.actions, arg = m.arg;
    let r;
    switch (m.action) {
      case 'clock': r = await a.clock(!!arg); break;
      case 'nap': r = await a.nap(); break;
      case 'wake': r = await a.wake(); break;
      case 'play': r = await a.play(String(arg || '')); break;
      case 'readout': r = await this.readout(arg && arg.kind, !!(arg && arg.on), false); break;
      case 'setting': r = await a.setting(arg && arg.key, arg && arg.value); break;
      case 'startBridge': r = await a.startBridge(); break;
      case 'showLog': r = await a.showLog(); break;
      default: r = { ok: false, message: 'Not something the panel can do.' };
    }
    this.post({ type: 'result', id: m.id, ok: r.ok, message: r.message });
    return r;
  }

  /** the turn report or the frame log on or off; from the palette, the panel shows it as it opens */
  async readout(kind, on, announce = true) {
    if (kind !== 'turns' && kind !== 'frames') return { ok: false, message: 'There is no such readout.' };
    const r = await this.actions.readout(kind, on);
    if (r.ok) this.readouts[kind] = on;
    if (announce) this.post({ type: 'result', id: `readout-${kind}`, ok: r.ok, message: r.message });
    this.show();
    return r;
  }

  replica(line) { this.post({ type: 'replica', lines: [line] }); }
  readoutLine(line) { this.post({ type: 'readout', line }); }
}

module.exports = { Panel, resync, TELLS };
