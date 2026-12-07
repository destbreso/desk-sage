// The extension's side of the bridge end to end, without hardware: the real bridge in emulator mode (a temporary
// home), the emulator's page in headless Chromium as the board, and the extension host's own client (bridge.js)
// asking what the panel asks. The clock and the turn report answered by the board itself, an act and the replica's lines,
// a nap and a wake, the board's settings as it says them, a setting kept in config.json and given to the board, the art,
// and what is refused.
//   node tools/vscode/test/e2e.check.mjs          (about half a minute)
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, statSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..', '..', '..');
const { browser, sleep, freePort } = await import(join(ROOT, 'emulator', 'checks', 'browser.mjs'));
const { Bridge } = createRequire(import.meta.url)('../bridge.js');

const home = mkdtempSync(join(tmpdir(), 'desk-sage-e2e-')), port = await freePort(), ART = join(ROOT, 'firmware', 'data', 'sage.bin');
const bridgeProc = spawn('python3', [join(ROOT, 'tools', 'buddy_bridge.py'), '--emulator', '--port', String(port), '--art', ART], { env: { ...process.env, DESKBUDDY_HOME: home }, stdio: 'ignore' });
const steps = [], failed = [];
const step = (name, ok, said = '') => { steps.push(`${ok ? 'ok  ' : 'FAIL'} ${name}${said ? `: ${said}` : ''}`); if (!ok) failed.push(name); };
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(25); } return null; };
let b = null, client = null;
try {
  client = new Bridge({ port: () => port });
  const seen = { readout: [], replica: [] };
  client.on('readout', (l) => seen.readout.push(l));
  client.on('replica', (l) => seen.replica.push(l));
  client.start();
  step('the stream', !!(await until(() => client.up && client.status, 15000)));
  b = await browser({ width: 1000, height: 800 });
  await b.go(`http://127.0.0.1:${port}/emulator/`);
  step('the emulator connected as the board', !!(await until(() => client.status && client.status.device, 20000)), client.status && client.status.link);
  await sleep(4500);                                            // (the board forms out of the rain as it boots)
  const said = () => client.status.settings || {};
  step('its tap threshold as the board says it, asked when it connected', !!(await until(() => said().tap_g === 0.35)), String(said().tap_g));
  step('its clock look not known before the board says it, with the board\'s default beside it',
    said().clock_look == null && said().clock_idle == null && !!client.status.board_first && client.status.board_first.clock_look === 'c');

  let r = await client.board('C on');
  step('the clock on, answered by the board', r.ok && /^ok clock=on look=[abc] idle=\d+ time=/.test(r.text), r.text);
  step('the state says the clock is on', !!(await until(() => client.status.clock && client.status.clock.state === 'on')));
  step('the replica told to follow it', !!(await until(() => seen.replica.includes('C on'))));
  r = await client.board('C off');
  step('the clock off', r.ok && /^ok clock=off/.test(r.text), r.text);
  await sleep(3500);                                            // (the time falls apart and Sage forms again)

  r = await client.play('nod');
  step('an act played', r.ok, r.text);
  step('the state says what plays', !!(await until(() => client.status.playing && client.status.playing.act === 'nod')));
  step('the replica given the act', !!(await until(() => seen.replica.includes('e nod'))));
  await sleep(3000);

  // (the frame log, D, is the real board's; the emulator has the turn report, M, which says every jolt it felt)
  r = await client.board('M 1');
  step('the turn report on', r.ok && r.text === 'ok turnlog=1', r.text);
  await b.ev(`[...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Knock').click()`);
  step('its lines streamed as the board said them', !!(await until(() => seen.readout.some((l) => /^(jolt|turn) /.test(l)))), seen.readout[0]);
  r = await client.board('M 0');
  step('the turn report off', r.ok && r.text === 'ok turnlog=0', r.text);
  const log = readFileSync(join(home, 'bridge.log'), 'utf8');
  step('readout lines kept out of bridge.log while streamed', !/board: (jolt|turn|fd) /.test(log));

  r = await client.nap();
  step('a nap', r.ok && !!(await until(() => client.status.napping === true)));
  r = await client.wake();
  step('a wake', r.ok && !!(await until(() => client.status.napping === false)));

  r = await client.settings({ tap_g: 0.2, slack_vip_minutes: 40 });
  const cfg = JSON.parse(readFileSync(join(home, 'config.json'), 'utf8'));
  step('a setting kept in config.json, the owner\'s alone', r.ok && cfg.tap_g === 0.2 && cfg.slack_vip_minutes === 40 && (statSync(join(home, 'config.json')).mode & 0o777) === 0o600);
  step('and given to the board', /-> T 0\.20/.test(readFileSync(join(home, 'bridge.log'), 'utf8')));
  step('and the answer is what the board took', r.json && r.json.tap_g === 0.2, r.json && String(r.json.tap_g));
  r = await client.settings({ clock_idle: 7 });
  step('the screen saver answered by the board', r.ok && r.json && r.json.clock_idle === 7 && r.json.clock_look === 'c', r.json && String(r.json.clock_idle));

  r = await client.art();
  step('the art, for the replica', r.ok && r.raw.length === statSync(ART).size, `${r.raw && r.raw.length} bytes`);
  r = await client.board('w ssid\tpassword');
  step('a command the panel may not send, refused', r.status === 400, r.text);
  r = await client.settings({ slack_token: 'xoxp-x' });
  step('a setting the panel may not change, refused', r.status === 400, r.text);
  r = await client.ask('POST', '/editor', { kind: 'save' });
  step('the editor still heard', r.status === 204);
} catch (e) {
  step('ran', false, e.message);
} finally {
  if (client) client.stop();
  if (b) { try { await b.close(); } catch { /* (its profile, left for the system's temp cleaning) */ } }
  bridgeProc.kill();
  await sleep(300);
  rmSync(home, { recursive: true, force: true });
}
console.log(steps.join('\n'));
if (failed.length) { console.error(`${failed.length} failed`); process.exitCode = 1; } else console.log('every step passed');
