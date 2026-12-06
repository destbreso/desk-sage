// The clock (sheet 25) on a fake clock, with Sage's own art: the twist that switches it (and the spin, the quarter
// turn left turned and the wiggle that do not), the way from Sage to the clock and back, the C command and the three looks, the time it does not
// know, what it does while it shows, and its frames against the firmware's own clock.h (tools/clock_check.cpp, built
// with clang++; skipped without it).

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { Board, BL_NIGHT } from '../board.mjs';
import { inflate } from '../inflate-node.mjs';
import { Hand } from '../gestures.mjs';
import * as clockface from '../clock.mjs';
import { compare } from '../checks/clock_fidelity.mjs';

const SAGE = new Uint8Array(readFileSync(new URL('../../firmware/data/sage.bin', import.meta.url)));
const TESTCARD = new Uint8Array(readFileSync(new URL('../testcard/testcard.bin', import.meta.url)));
const DASH = clockface.DASH;

// a board playing Sage's art, out of the rain after its boot, with a hand on it and what it says (and when)
function make(art = SAGE) {
  const clock = { t: 0 }, said = [], at = [];
  const b = new Board({ millis: () => clock.t, micros: () => clock.t * 1000, random: () => 0, say: l => { said.push(l); at.push(clock.t); }, inflate });
  const hand = new Hand();
  b.feel = ms => hand.reading(ms);
  b.setup(art);
  const run = (ms, step = 4) => { for (let i = 0; i < ms; i += step) { clock.t += step; b.loop(); } };
  const cmd = line => { b.receive(line + '\n'); run(4); };
  const state = () => b.state().clockFace.state;
  run(5000);
  said.length = 0; at.length = 0;
  return { b, clock, said, at, hand, run, cmd, state };
}
// the clock's states and what the player plays, in order, sampled every few milliseconds
function trace(m, ms) {
  const seen = [];
  for (let i = 0; i < ms; i += 4) { m.run(4); const k = `${m.state()} ${m.b.state().playing}`; if (seen.at(-1) !== k) seen.push(k); }
  return seen;
}
const states = seen => seen.map(k => k.split(' ')[0]).filter((v, i, a) => a[i - 1] !== v);
// to the next whole second of the bridge's clock, then ms into it
const intoSecond = (m, ms) => m.run((1000 - (m.clock.t - m.b.clockAt) % 1000) % 1000 + ms);
// a cell the glyph engine reads as green (the colon), as clock.mjs reads it
const greenCells = f => [...f.lit.subarray(0, f.n)].filter(c => {
  const R = f.sum[c * 3] / 64, G = f.sum[c * 3 + 1] / 64, B = f.sum[c * 3 + 2] / 64, L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
  return G > R * 1.25 && G > B * 1.1 && L > 70;
});

describe('the twist (motion.h, fed by the demo\'s hand)', () => {
  // by hand (Shift, Alt and drag): through these angles from where it was grabbed, each reached in 8 steps of 16 ms,
  // then let go; a repeated angle is a moment held there
  const turn = (m, ...path) => {
    m.hand.grab('turn', m.clock.t);
    let at = 0;
    for (const deg of path) { for (let k = 1; k <= 8; k++) { m.hand.drag(2 * (at + (deg - at) * k / 8), 0, m.clock.t); m.run(16); } at = deg; }
    m.hand.release(m.clock.t); m.run(2500);
  };
  const told = m => m.said.filter(l => /^(twist|quarter|clock)/.test(l));

  test('twisted a quarter out and back, let go: told once with how far it went out, 0.8 s after it stopped, and the clock comes on; not also a move', () => {
    const m = make(), start = m.clock.t;
    assert.ok(m.hand.start('twist', m.clock.t));
    m.run(4000);
    assert.deepEqual(m.said, ['twist 89', 'clock on']);
    const after = m.at[0] - start;
    assert.ok(after >= 2250 && after < 2350, `told ${after} ms after it started turning (1.5 s out and back, 0.8 s still)`);
  });

  test('a whole spin is still a spin: dizzy, and no twist', () => {
    const m = make();
    m.hand.start('spin', m.clock.t);
    const seen = trace(m, 5000);
    assert.deepEqual(m.said, ['spun 0.9']);
    assert.ok(seen.some(k => k.endsWith('tap_dizzy')), seen.join(' > '));
    assert.equal(m.state(), 'off');
  });

  test('by hand: a twist either way switches it; one too small, a wiggle or one too far does nothing', () => {
    const m = make();
    turn(m, 90, 90, 0);
    assert.match(told(m).join(', '), /^twist (7[5-9]|8\d|9[0-5]), clock on$/);
    m.run(8000); m.said.length = 0;
    turn(m, -90, -90, 0);
    assert.match(told(m).join(', '), /^twist -(7[5-9]|8\d|9[0-5]), clock off$/);
    m.run(8000); m.said.length = 0;
    turn(m, 40, 40, 0);
    assert.deepEqual(told(m), [], `too small: ${m.said}`);
    turn(m, 65, 65, 0, 65, 65, 0);
    assert.deepEqual(told(m), [], `a wiggle: ${m.said}`);
    turn(m, 160, 160, 0);
    assert.deepEqual(told(m), [], `too far: ${m.said}`);
    assert.equal(m.state(), 'off');
  });

  test('a quarter turn left turned switches nothing, and neither does turning it back', () => {
    const m = make();
    turn(m, 90);
    assert.deepEqual(told(m), [], `left turned: ${m.said}`);
    turn(m, -90);
    assert.deepEqual(told(m), [], `turned back: ${m.said}`);
    turn(m, 90);
    m.hand.home(m.clock.t); m.run(3000);
    assert.deepEqual(told(m), [], `back home: ${m.said}`);
    assert.equal(m.state(), 'off');
  });
});

describe('the clock', () => {
  test('Sage comes apart into the rain and the rain forms the time; back, the time falls apart and Sage forms out of it', () => {
    const m = make();
    m.cmd('h 52020');                                      // 14:27
    m.cmd('C');
    const there = trace(m, 8000);
    assert.deepEqual(states(there), ['leaving', 'forming', 'showing']);
    assert.ok(there.includes('leaving glyph_dissolve'), there.join(' > '));
    assert.equal(m.b.clockRain0, 96, 'the rain goes on where the dissolve left it');
    assert.deepEqual(m.b.clockShown.chars, [1, 4, 2, 7]);
    m.cmd('C');
    const back = trace(m, 8000);
    assert.deepEqual(states(back).slice(0, 2), ['unforming', 'returning']);
    assert.ok(back.includes('off glyph_form'), back.join(' > '));
    assert.equal(m.b.state().playing, 'idle');
    assert.equal(m.b.clockShown, null, 'Sage on the screen again');
  });

  test('it forms from the colon outward, as Sage forms from its eyes', () => {
    const b = make().b, f = b.face, out = new Uint8Array(clockface.FRAME_BYTES);
    clockface.read(f, 0, [1, 4, 2, 7], true);
    const colon = new Set(greenCells(f).map(c => (c % 30) * 8 + 4 + ',' + (Math.floor(c / 30) * 8 + 4)));
    assert.equal(colon.size, 4);
    let first = null;
    for (let r = 0; r <= 1 && !first; r += 0.02) {
      const n = clockface.frame(f, out, clockface.FORM, r, 0, false, 100);
      if (n > 2) first = Array.from({ length: (n - 2) / 7 }, (_, i) => (out[2 + 7 * i] | out[3 + 7 * i] << 8) + ',' + (out[4 + 7 * i] | out[5 + 7 * i] << 8));
    }
    assert.ok(first && first.every(p => colon.has(p)), `the first cells formed: ${first}`);
  });

  test('C switches it, "on" and "off" say which, a, b and c set its look, anything else is refused', () => {
    const m = make();
    assert.equal(m.b.state().clockFace.look, 'c', 'seven segments at first');
    for (const [line, reply] of [['C a', 'ok clock=off look=a time=--:--'], ['C on', 'ok clock=on look=a time=--:--'], ['C 0', 'ok clock=off look=a time=--:--'],
      ['C', 'ok clock=on look=a time=--:--'], ['C', 'ok clock=off look=a time=--:--'], ['C 1', 'ok clock=on look=a time=--:--'], ['C b', 'ok clock=on look=b time=--:--'],
      ['C x', 'err use: C [on|off|a|b|c]']]) {
      m.cmd(line);
      assert.equal(m.said.at(-1), reply, line);
    }
  });

  test('the three looks draw the same time three ways; A and B with a green colon, C with none', () => {
    const pictures = {};
    for (const look of 'abc') {
      const m = make();
      m.cmd('h 52020'); m.cmd('C ' + look); m.cmd('C');
      m.run(8000); intoSecond(m, 100);
      assert.equal(m.state(), 'showing');
      pictures[look] = { fb: m.b.fb.slice(), green: greenCells(m.b.face).length, cells: m.b.face.n };
    }
    for (const [x, y] of [['a', 'b'], ['b', 'c'], ['a', 'c']]) assert.ok(pictures[x].fb.some((v, i) => v !== pictures[y].fb[i]), `${x} and ${y} differ`);
    assert.equal(pictures.a.green, 4);
    assert.ok(pictures.b.green >= 4);
    assert.equal(pictures.c.green, 0);
    assert.ok(pictures.c.cells > 150, `C lights ${pictures.c.cells} cells`);
  });

  test('with no time from the internet or the bridge it shows --:--, its colon still; the bridge\'s time shows at once', () => {
    const m = make();
    m.cmd('C'); m.run(8000);
    assert.deepEqual(m.b.clockShown.chars, [DASH, DASH, DASH, DASH]);
    const colons = new Set();
    for (let i = 0; i < 10; i++) { m.run(100); colons.add(m.b.clockShown.colon); }
    assert.deepEqual([...colons], [true]);
    assert.match(m.said.at(-1), /time=--:--$/);
    m.cmd('h 52020'); m.run(200);
    assert.deepEqual(m.b.clockShown.chars, [1, 4, 2, 7]);
  });

  test('the minutes move on with the bridge\'s clock, and the colon blinks once a second', () => {
    const m = make();
    m.cmd('h 52079');                                      // 14:27:59
    m.cmd('C'); m.run(8000);
    intoSecond(m, 100); const on = m.b.clockShown.colon;
    m.run(500); const off = m.b.clockShown.colon;
    assert.deepEqual([on, off], [true, false]);
    assert.deepEqual(m.b.clockShown.chars, [1, 4, 2, 8], 'past 14:28');
  });

  test('while it shows: the bridge\'s moods are kept and Sage comes back in the one it is in; acts and taps change nothing', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(8000);
    m.cmd('s working');
    m.run(2000);
    assert.equal(m.b.state().target, 'working');
    m.said.length = 0;
    m.cmd('e hello');
    assert.deepEqual(m.said, ['err the clock is showing']);
    m.said.length = 0;
    m.b.sample(1.0); m.run(100);
    assert.deepEqual(m.said, [], 'a tap is neither answered nor told');
    assert.equal(m.state(), 'showing');
    m.cmd('C');
    const back = trace(m, 9000);
    const form = back.indexOf('off glyph_form');
    assert.ok(form > 0 && back.slice(form).some(k => k === 'off idle>working'), back.join(' > '));
    assert.equal(m.b.state().playing, 'working');
  });

  test('the bridge gone while it shows: no dissolve into the rain, the clock stays', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(8000);
    const seen = trace(m, 62000);
    assert.equal(m.b.state().offline, true);
    assert.ok(!seen.some(k => k.endsWith('glyph_dissolve')), seen.join(' > '));
    assert.equal(m.state(), 'showing');
  });

  test('at night it dims as Sage does, and its ink turns green', () => {
    const m = make();
    m.cmd('h 7100'); m.cmd('C'); m.run(8000);
    assert.equal(m.b.clockShown.state, 'showing');
    const cream = m.b.fb.slice();
    m.cmd('s night'); m.run(6000);
    assert.equal(m.b.state().backlight, BL_NIGHT);
    assert.equal(m.b.clockShown.ink, 'green');
    // how much greener than red its bright pixels are: cream is about even, the green ink well over
    const tint = fb => { let s = 0, n = 0; for (const v of fb) { const r = ((v >> 11) & 31) << 3, g = ((v >> 5) & 63) << 2; if (g > 150) { s += g - r; n++; } } return s / n; };
    assert.ok(tint(m.b.fb) > 30 && tint(cream) < 15, `${tint(m.b.fb).toFixed(0)} at night, ${tint(cream).toFixed(0)} by day`);
  });

  test('turned back on its way in, it forms all the same and then falls apart: it never cuts', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(200); m.cmd('C');
    const seen = trace(m, 16000);
    assert.deepEqual(states(seen), ['leaving', 'forming', 'unforming', 'returning', 'off']);
    assert.equal(m.b.state().playing, 'idle');
  });

  test('the corner marks say what the mood hidden by the clock would', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('s alert'); m.cmd('o 0 1 0'); m.run(2000);
    assert.equal(m.b.overlayVisible(), false, 'alert says it already');
    m.cmd('C'); m.run(8000);
    assert.equal(m.b.overlayVisible(), true);
  });

  test('an art with none of the rain\'s glyphs has no clock', () => {
    const m = make(TESTCARD);
    assert.equal(m.b.state().clockFace.glyphs, 0);
    m.cmd('C');
    assert.equal(m.said.at(-1), "err the art has none of the rain's glyphs: no clock");
    m.hand.start('twist', m.clock.t); m.run(4000);
    assert.deepEqual(m.said.filter(l => /^(twist|clock)/.test(l)), ['twist 89'], 'told, and nothing more');
    assert.equal(m.state(), 'off');
  });
});

const clang = spawnSync('clang++', ['--version']).status === 0;
test('its frames are clock.h\'s: the same bytes, the same pixels', { skip: !clang && 'clang++ is not installed' }, () => {
  const r = compare();
  assert.equal(r.found, 78);
  assert.equal(r.emulatorFound, 78);
  assert.equal(r.sameBytes, r.frames, `frames differing: ${r.differ}`);
  assert.equal(r.samePixels, r.frames);
});
