// A fake of the bridge's routes the extension uses, on a free port of this machine: its status and stream, the acts,
// a nap and a wake, a board command answered as the board answers, the settings as its board took them and the art. What it was asked is
// recorded.
'use strict';
const http = require('node:http');

function fakeBridge(start = {}) {
  const asked = [], streams = [];
  const status = { mood: 'working', sent: 'working', counts: { working: 2, alert: 0, unseen: 0 }, device: true, link: 'usb', napping: false,
    mind: { ready: true, acts: 64 }, battery: 0.64, playing: { act: 'holo_read', since: 1 }, clock: { state: 'off', look: 'c', idle: 3, time: '14:32' },
    board: { seen_at: Date.now() / 1000 - 1, wifi: null }, decisions: [{ t: 1765030000, signal: 'work', what: 'reading', act: 'holo_read', source: 'claude' }],
    settings: { clock_look: 'c', clock_idle: 3, tap_g: 0.15, mind: true, slack_vip_minutes: 30 }, ...start };
  const acts = ['tap', 'fidget', 'balance', 'holo_read', 'holo_delegate', 'holo_delegate_two', 'tap_hello', 'nod'];
  const answers = { C: 'ok clock=%s look=c idle=3 time=14:32', M: 'ok turnlog=%s', D: 'ok framelog=%s', T: 'ok threshold=%sg' };
  const send = (res, kind, data) => res.write(`event: ${kind}\ndata: ${typeof data === 'string' ? data : JSON.stringify(data)}\n\n`);
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => {
      asked.push([req.method, req.url, body]);
      const reply = (code, text = '', type = 'text/plain') => { res.writeHead(code, { 'Content-Type': type }); res.end(text); };
      const json = (code, o) => reply(code, JSON.stringify(o), 'application/json');
      if (req.method === 'GET' && req.url === '/events') {
        if (start.noStream) return reply(404);
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        send(res, 'state', status);
        streams.push(res);
        return undefined;
      }
      if (req.method === 'GET' && req.url === '/status') return json(200, status);
      if (req.method === 'GET' && req.url === '/play') return json(200, acts);
      if (req.method === 'GET' && req.url === '/art') return reply(200, Buffer.alloc(64, 7), 'application/octet-stream');
      if (req.method === 'POST' && req.url === '/play') return acts.includes(body) ? (status.device ? reply(200, 'ok') : reply(503, "couldn't reach the board")) : reply(404, 'no such act');
      if (req.method === 'POST' && (req.url === '/nap' || req.url === '/wake')) { status.napping = req.url === '/nap'; return reply(200, 'ok'); }
      if (req.method === 'POST' && req.url === '/board') {
        if (!status.device) return reply(503, 'the board is not connected');
        const [cmd, arg = ''] = body.split(' ');
        if (!answers[cmd]) return reply(400, 'not a command the panel may send');
        const value = cmd === 'C' ? (arg === 'off' ? 'off' : 'on') : arg;
        if (cmd === 'C') status.clock.state = value;
        return reply(200, answers[cmd].replace('%s', value));
      }
      if (req.url === '/settings') {
        if (req.method === 'GET') return json(200, status.settings);
        let patch; try { patch = JSON.parse(body); } catch { return reply(400, 'a JSON object'); }
        if (Object.keys(patch).some((k) => !(k in status.settings))) return reply(400, 'not a setting the panel may change');
        for (const [k, v] of Object.entries(patch)) if (!fake.refuses.includes(k)) status.settings[k] = v;     // (as the board took them)
        return json(200, status.settings);
      }
      if (req.method === 'POST' && req.url === '/editor') return reply(204);
      return reply(404);
    });
  });
  const fake = {
    status, asked, refuses: [],                        // (settings its board does not take, as an older firmware)
    push(kind, data) { for (const s of streams) send(s, kind, data); },
    close: () => new Promise((r) => { for (const s of streams) s.destroy(); server.close(() => r()); }),
  };
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(Object.assign(fake, { port: server.address().port }))));
}

module.exports = { fakeBridge };
