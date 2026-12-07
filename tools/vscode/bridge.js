// The bridge on this Mac, as the extension host speaks to it (the panel's webview never does: its requests would carry
// a webview's origin, which the bridge refuses). One stream (GET /events) brings Sage's state, the mind's decisions,
// the board's readouts and the lines the bridge sends the board; when the stream is gone, it is tried again, sooner
// at first. Requests answer { ok, status, text, json, raw } and never throw.
'use strict';
const http = require('node:http');
const { EventEmitter } = require('node:events');

const RETRY = [1000, 2000, 5000, 10000];         // waits before connecting again, the last repeated
const ASK_MS = 3000, BOARD_MS = 4000;            // how long a request may take (a board command waits for the board)

class Bridge extends EventEmitter {
  constructor({ port = () => 47823, request = http.request } = {}) {
    super();
    this.port = port; this.httpRequest = request;
    this.up = null;                 // null not known yet, true reached, false not running
    this.status = null;             // the last state it gave
    this.everUp = false;
    this.tries = 0; this.timer = null; this.stream = null; this.stopped = false;
  }

  start() { this.stopped = false; this.connect(); }
  stop() { this.stopped = true; clearTimeout(this.timer); if (this.stream) this.stream.destroy(); this.stream = null; }

  setUp(up) {
    if (up && !this.everUp) this.everUp = true;
    if (this.up !== up) { this.up = up; this.emit('up', up); }
  }

  /** the stream: Server-Sent Events, `event: <kind>` and `data: <json or text>`, a blank line after each */
  connect() {
    if (this.stopped) return;
    clearTimeout(this.timer);
    const req = this.httpRequest({ host: '127.0.0.1', port: this.port(), path: '/events', method: 'GET', headers: { Accept: 'text/event-stream' } }, (res) => {
      if (res.statusCode !== 200) { res.resume(); this.setUp(true); return this.poll(); }   // (a bridge older than the stream: its status, now and then)
      this.tries = 0; this.setUp(true); this.stream = res;
      res.setEncoding('utf8');
      let buf = '';
      res.on('data', (chunk) => {
        buf += chunk;
        let at;
        while ((at = buf.indexOf('\n\n')) >= 0) { this.message(buf.slice(0, at)); buf = buf.slice(at + 2); }
      });
      res.on('end', () => this.lost());
      res.on('error', () => this.lost());
    });
    req.on('error', () => this.lost());
    req.end();
    this.request = req;
  }

  message(block) {
    let kind = 'message', data = '';
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) kind = line.slice(6).trim();
      else if (line.startsWith('data:')) data += (data ? '\n' : '') + line.slice(5).replace(/^ /, '');
    }
    if (kind === 'state') {
      try { this.status = JSON.parse(data); this.emit('state', this.status); } catch { /* (a broken message: the next one) */ }
    } else if (kind === 'decision') {
      try { this.emit('decision', JSON.parse(data)); } catch { /* skip */ }
    } else if (kind === 'readout' || kind === 'replica') this.emit(kind, data);
  }

  lost() {
    if (this.stream) { this.stream.destroy(); this.stream = null; }
    if (this.stopped) return;
    this.setUp(false);
    this.timer = setTimeout(() => this.connect(), RETRY[Math.min(this.tries++, RETRY.length - 1)]);
  }

  /** an older bridge, without the stream: its status every two seconds */
  async poll() {
    if (this.stopped) return;
    const r = await this.ask('GET', '/status');
    if (!r.ok) return this.lost();
    this.status = r.json; this.emit('state', this.status);
    this.timer = setTimeout(() => this.poll(), 2000);
  }

  /** one request; the body a string or an object (sent as JSON) */
  ask(method, path, body, ms = ASK_MS) {
    return new Promise((resolve) => {
      const data = body === undefined ? null : typeof body === 'string' ? body : JSON.stringify(body);
      let done = false;
      const finish = (r) => { if (!done) { done = true; resolve(r); } };
      try {
        const req = this.httpRequest({ host: '127.0.0.1', port: this.port(), path, method, timeout: ms,
          headers: data === null ? {} : { 'Content-Type': typeof body === 'string' ? 'text/plain' : 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
          const chunks = [];
          res.on('data', (c) => chunks.push(c));
          res.on('end', () => {
            const raw = Buffer.concat(chunks), text = raw.toString('utf8');
            let json = null;
            if (/json/.test(res.headers['content-type'] || '')) { try { json = JSON.parse(text); } catch { /* keep the text */ } }
            finish({ ok: res.statusCode >= 200 && res.statusCode < 300, status: res.statusCode, text, json, raw });
          });
          res.on('error', () => finish({ ok: false, status: 0, text: 'the bridge stopped answering' }));
        });
        req.on('timeout', () => { req.destroy(); finish({ ok: false, status: 0, text: 'the bridge took too long' }); });
        req.on('error', (e) => finish({ ok: false, status: 0, text: e.code === 'ECONNREFUSED' ? "the bridge isn't running" : 'the bridge could not be reached' }));
        req.end(data === null ? undefined : data);
      } catch {
        finish({ ok: false, status: 0, text: 'the bridge could not be reached' });
      }
    });
  }

  // the everyday actions
  play(act) { return this.ask('POST', '/play', act); }
  acts() { return this.ask('GET', '/play'); }
  nap() { return this.ask('POST', '/nap', ''); }
  wake() { return this.ask('POST', '/wake', ''); }
  board(cmd) { return this.ask('POST', '/board', cmd, BOARD_MS); }
  settings(patch) { return patch ? this.ask('POST', '/settings', patch) : this.ask('GET', '/settings'); }
  art() { return this.ask('GET', '/art', undefined, 10000); }
}

module.exports = { Bridge };
