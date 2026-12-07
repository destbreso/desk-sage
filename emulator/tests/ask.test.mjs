// A new program only with a yes on the glass (POST /update/ask, then POST /update/app): the question's instructions
// against firmware/src/ask.h byte for byte (tools/ask_check.cpp, skipped without clang++), what it draws, and the
// board's answers on a fake clock: three taps by hand say yes, nothing else does, and the yes is spent on one program.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Board, ASK_MS, ARMED_MS, KNOCK_MIN_MS } from '../board.mjs';
import { Canvas, W } from '../vec.mjs';
import * as ask from '../ask.mjs';
import { inflate } from '../inflate-node.mjs';

const TESTCARD = new Uint8Array(readFileSync(new URL('../testcard/testcard.bin', import.meta.url)));
const clang = spawnSync('clang++', ['--version']).status === 0;

function make(art = TESTCARD) {
  const clock = { t: 0 }, said = [], shown = [];
  const b = new Board({ millis: () => clock.t, micros: () => clock.t * 1000, random: () => 0, say: l => said.push(l), push: fb => shown.push(fb.slice()), inflate });
  b.setup(art);
  const run = (ms, step = 4) => { for (let i = 0; i < ms; i += step) { clock.t += step; b.loop(); } };
  const cmd = line => { b.receive(line + '\n'); run(4); };
  run(3000); cmd('h 43200'); run(500);
  said.length = 0;
  return { b, clock, said, shown, run, cmd };
}
// taps by hand, a jolt each, gap ms apart
const taps = (m, n, gap = 250) => { for (let i = 0; i < n; i++) { if (i) m.run(gap); m.b.sample(1.0); } m.run(100); };
const state = m => m.b.onAskState().body;

describe('the question on the glass', () => {
  test('ask.mjs builds the bytes ask.h builds, for every state it can show', { skip: !clang && 'clang++ is not installed' }, () => {
    const dir = mkdtempSync(join(tmpdir(), 'ask-check-')), exe = join(dir, 'ask_check');
    try {
      const root = fileURLToPath(new URL('../../', import.meta.url));
      const built = spawnSync('clang++', ['-O2', '-std=c++17', '-I', join(root, 'firmware', 'src'), join(root, 'tools', 'ask_check.cpp'), '-o', exe]);
      assert.equal(built.status, 0, built.stderr.toString());
      const lines = spawnSync(exe).stdout.toString().trim().split('\n');
      assert.equal(lines.length, 2 * 6 * (ask.STEPS + 3));
      for (const line of lines) {
        const [taps, left, yes, hex] = line.split(' ');
        assert.equal(Buffer.from(ask.screen(+taps, +left, yes === '1')).toString('hex'), hex, line.slice(0, 20));
        assert.ok(hex.length / 2 <= ask.MAX);
      }
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test('it draws a ring hollow until its tap lands, and every instruction is whole', () => {
    const cv = new Canvas();
    const ring = (n, i) => { const buf = ask.screen(n, ask.STEPS, false); cv.play(buf, 0, buf.length); assert.equal(cv.overflow, false); return cv.fb[150 * W + 78 + 42 * i]; };
    assert.equal(ring(0, 0), 0, 'hollow: black inside');
    assert.notEqual(ring(1, 0), 0, 'the first tap fills the first');
    assert.equal(ring(1, 1), 0);
    const yes = ask.screen(0, 0, true); cv.play(yes, 0, yes.length);
    assert.ok([0, 1, 2].every(i => cv.fb[150 * W + 78 + 42 * i] !== 0), 'the yes: all three filled');
    assert.equal(cv.fb[202 * W + 120], 0, 'and no bar');
  });
});

describe('a new program asks', () => {
  test('three taps by hand say yes; the program is taken once, and the yes is spent', () => {
    const m = make();
    assert.equal(m.b.onAsk().status, 202);
    assert.deepEqual(state(m), { state: 'waiting', left: 30 });
    assert.deepEqual(m.said, ['update asked: tap the glass three times within 30 s']);
    taps(m, 3);
    assert.equal(state(m).state, 'yes');
    assert.equal(m.said.at(-1), 'update confirmed');
    assert.deepEqual(m.b.postApp(), { status: 200, body: 'ok, restarting' });
    assert.equal(m.b.postApp().status, 403, 'the yes is spent on one program');
  });

  test('no program without a question first', () => {
    const m = make();
    const r = m.b.postApp();
    assert.equal(r.status, 403);
    assert.match(r.body, /^err not confirmed on the device/);
  });

  test('with no three taps in 30 s it says no, and Sage is back', () => {
    const m = make();
    m.b.onAsk(); m.run(1000);
    assert.equal(m.b.state().ask.state, 'waiting');
    m.run(ASK_MS);
    assert.deepEqual(state(m), { state: 'no', left: 0, why: 'no three taps on the glass within 30 s' });
    assert.equal(m.said.at(-1), 'update refused: no three taps on the glass within 30 s');
    assert.equal(m.b.postApp().status, 403);
    const n = m.shown.length; m.run(500);
    assert.ok(m.shown.length > n, 'drawing again');
    assert.equal(m.b.lastFrame & 0x20000000, 0, 'Sage, not the question');
  });

  test('a yes with no program within a minute runs out', () => {
    const m = make();
    m.b.onAsk(); taps(m, 3);
    m.run(ARMED_MS);
    assert.equal(state(m).state, 'no');
    assert.equal(state(m).why, 'the yes was given, but no program came within a minute');
    assert.equal(m.b.postApp().status, 403);
  });

  test('taps too far apart are not three running', () => {
    const m = make();
    m.b.onAsk(); taps(m, 3, 800);
    assert.equal(state(m).state, 'waiting');
    assert.equal(m.b.state().ask.taps, 1, 'each starts the run again');
  });

  test('"X 3" is refused while it asks, and knocks given by "X" never say yes', () => {
    let m = make();
    m.b.onAsk(); m.cmd('X 3'); m.run(500);
    assert.equal(m.said.at(-1), 'err a new program is asking: only a hand on the glass answers it');
    assert.equal(state(m).state, 'waiting');
    m = make();
    m.b.onAsk();
    const t = m.clock.t;
    m.b.knock(t, true); m.b.knock(t + KNOCK_MIN_MS); m.b.knock(t + 2 * KNOCK_MIN_MS);   // a given knock in the run
    m.run(200);
    assert.equal(state(m).state, 'waiting');
    assert.ok(!m.said.includes('update confirmed'));
  });

  test('taps from before the question do not count toward its three', () => {
    const m = make();
    m.b.sample(1.0); m.run(250); m.b.sample(1.0); m.run(100);
    m.b.onAsk(); m.run(100); m.b.sample(1.0); m.run(100);
    assert.equal(state(m).state, 'waiting');
    assert.equal(m.b.state().ask.taps, 1);
  });

  test('with no drawings it still asks, and three taps say yes', () => {
    const m = make(null);
    assert.equal(m.b.A.ok, false);
    m.b.onAsk(); m.run(200);
    assert.ok(m.shown.length > 0, 'the question shows');
    taps(m, 3);
    assert.equal(state(m).state, 'yes');
    assert.equal(m.b.postApp().status, 200);
  });
});
