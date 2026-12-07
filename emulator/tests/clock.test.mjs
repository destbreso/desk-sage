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
import { Hand, reading, knockShape } from '../gestures.mjs';
import * as clockface from '../clock.mjs';
import { compare } from '../checks/clock_fidelity.mjs';

const SAGE = new Uint8Array(readFileSync(new URL('../../firmware/data/sage.bin', import.meta.url)));
const TESTCARD = new Uint8Array(readFileSync(new URL('../testcard/testcard.bin', import.meta.url)));
const DASH = clockface.DASH;

// a board playing Sage's art, out of the rain after its boot, with a hand on it and what it says (and when); for long
// runs, without drawing
function make(art = SAGE, { draw = true, random = () => 0 } = {}) {
  const clock = { t: 0 }, said = [], at = [];
  const b = new Board({ millis: () => clock.t, micros: () => clock.t * 1000, random, say: l => { said.push(l); at.push(clock.t); }, inflate });
  const hand = new Hand();
  b.feel = ms => hand.reading(ms);
  if (!draw) { b.drawFrame = () => {}; b.drawClock = () => {}; b.drawOverlay = () => {}; }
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

  test('it forms from the colon outward, as Sage forms from its eyes, in every look', () => {
    const b = make().b, f = b.face, out = new Uint8Array(clockface.FRAME_BYTES);
    for (const look of [0, 1, 2]) {
      clockface.read(f, look, [1, 4, 2, 7], true);
      const colon = new Set(greenCells(f).map(c => (c % 30) * 8 + 4 + ',' + (Math.floor(c / 30) * 8 + 4)));
      assert.ok(colon.size >= 4, `look ${'abc'[look]}: ${colon.size} colon cells`);
      let first = null;
      for (let r = 0; r <= 1 && !first; r += 0.02) {
        const n = clockface.frame(f, out, clockface.FORM, r, 0, false, 100);
        if (n > 2) first = Array.from({ length: (n - 2) / 7 }, (_, i) => (out[2 + 7 * i] | out[3 + 7 * i] << 8) + ',' + (out[4 + 7 * i] | out[5 + 7 * i] << 8));
      }
      assert.ok(first && first.every(p => colon.has(p)), `look ${'abc'[look]}, the first cells formed: ${first}`);
    }
  });

  test('C switches it, "on" and "off" say which, a, b and c set its look, anything else is refused', () => {
    const m = make();
    assert.equal(m.b.state().clockFace.look, 'c', 'seven segments at first');
    for (const [line, reply] of [['C a', 'ok clock=off look=a idle=3 time=--:--'], ['C on', 'ok clock=on look=a idle=3 time=--:--'], ['C 0', 'ok clock=off look=a idle=3 time=--:--'],
      ['C', 'ok clock=on look=a idle=3 time=--:--'], ['C', 'ok clock=off look=a idle=3 time=--:--'], ['C 1', 'ok clock=on look=a idle=3 time=--:--'], ['C b', 'ok clock=on look=b idle=3 time=--:--'],
      ['C x', 'err use: C [on|off|a|b|c|idle <minutes>]']]) {
      m.cmd(line);
      assert.equal(m.said.at(-1), reply, line);
    }
  });

  test('the three looks draw the same time three ways, each with its colon in Sage\'s eyes\' green', () => {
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
    assert.equal(pictures.c.green, 4, 'C\'s colon, a square in the middle (sheet 26)');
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

describe('the clock as a screen saver', () => {
  const told = m => m.said.filter(l => /^clock /.test(l));
  // with the bridge there: its heartbeat every 15 s, and the acts it sends at the seconds given
  const bridged = (m, ms, acts = {}) => {
    for (let t = 0; t < ms; t += 1000) {
      if (t % 15000 === 0) m.cmd('h 43200');
      if (acts[t / 1000]) m.cmd('e ' + acts[t / 1000]);
      m.run(1000, 20);
    }
  };

  test('on its own, idle for 3 minutes with two fidgets played, Sage goes to the clock by itself, as by hand', () => {
    const m = make(SAGE, { draw: false });
    m.run(170000, 20);
    assert.ok(m.b.idleFidgets >= 2, `${m.b.idleFidgets} fidgets in the wait`);
    assert.deepEqual(told(m), [], 'not before 3 minutes');
    const seen = trace(m, 20000);
    assert.deepEqual(told(m), ['clock idle']);
    assert.ok(seen.includes('leaving glyph_dissolve') && seen.some(k => k.startsWith('showing')), seen.join(' > '));
    m.cmd('C');
    assert.equal(m.said.at(-1), 'ok clock=off look=c idle=3 time=--:--');
  });

  test('with the bridge: its fidgets count, and any other act starts the wait again', () => {
    const m = make(SAGE, { draw: false });
    bridged(m, 200000, { 30: 'fidget', 100: 'fidget', 150: 'hello' });
    assert.deepEqual(told(m), [], 'the hello at 150 s started it over');
    bridged(m, 200000, { 10: 'fidget', 60: 'fidget' });
    assert.deepEqual(told(m), ['clock idle']);
    assert.equal(m.b.state().clockFace.by, 'idle');
  });

  test('anything happening brings Sage back from it: a mood, an act, a tap, a move, a twist', () => {
    for (const [what, act] of [['a mood', m => m.cmd('s working')], ['an act', m => m.cmd('e hello')], ['a tap', m => m.b.sample(1.0)],
      ['a move', m => m.hand.start('tilt-left', m.clock.t)], ['a twist', m => m.hand.start('twist', m.clock.t)], ['C', m => m.cmd('C')]]) {
      const m = make(SAGE, { draw: false });
      m.cmd('C idle 1');
      bridged(m, 70000, { 1: 'fidget', 5: 'fidget' });
      bridged(m, 10000);
      assert.equal(m.state(), 'showing', what);
      m.said.length = 0;
      act(m); bridged(m, 12000);
      assert.ok(told(m).includes('clock off') || m.said.includes('ok clock=off look=c idle=1 time=12:00'), `${what}: ${m.said}`);
      assert.equal(m.state(), 'off', what);
      if (what === 'a tap') assert.ok(!m.said.includes('tap'), 'the tap is spent on that alone');
      if (what === 'a mood') assert.equal(m.b.state().playing, 'working', 'and Sage is back in that mood');
    }
  });

  test('its fidgets while it shows are not something happening; a clock put on by hand stays through a tap and a mood', () => {
    let m = make(SAGE, { draw: false });
    m.cmd('C idle 1');
    bridged(m, 80000, { 1: 'fidget', 5: 'fidget', 75: 'fidget' });
    assert.equal(m.state(), 'showing');
    m = make(SAGE, { draw: false });
    m.cmd('h 43200'); m.cmd('C'); m.run(9000, 20);
    m.b.sample(1.0); m.cmd('s working'); m.run(3000, 20);
    assert.equal(m.state(), 'showing');
    assert.deepEqual(told(m), []);
    m.hand.start('twist', m.clock.t); m.run(12000, 20);
    assert.deepEqual(told(m), ['clock off']);
    assert.equal(m.state(), 'off');
  });

  test('in the night mood it does not come on by itself, and one showing when night comes goes, and Sage dozes', () => {
    let m = make(SAGE, { draw: false });
    m.cmd('C idle 1');
    bridged(m, 20000, { 1: 'fidget', 5: 'fidget' });
    m.cmd('s night');
    bridged(m, 300000);
    assert.equal(m.b.state().target, 'night');
    assert.deepEqual(told(m), []);
    m = make(SAGE, { draw: false });
    m.cmd('C idle 1');
    bridged(m, 80000, { 1: 'fidget', 5: 'fidget' });
    assert.equal(m.state(), 'showing');
    m.cmd('s night'); bridged(m, 15000);
    assert.deepEqual(told(m), ['clock idle', 'clock off']);
    assert.equal(m.b.state().playing, 'night');
  });

  test('C idle sets the wait, 0 for never, and its answer says it', () => {
    const m = make(SAGE, { draw: false });
    m.cmd('C idle 5'); assert.equal(m.said.at(-1), 'ok clock=off look=c idle=5 time=--:--');
    m.cmd('C idle 0'); assert.equal(m.said.at(-1), 'ok clock=off look=c idle=0 time=--:--');
    for (const bad of ['C idle', 'C idle x', 'C idle 241', 'C idle -1']) { m.cmd(bad); assert.equal(m.said.at(-1), 'err use: C idle <minutes, 0 to 240, 0 for never>', bad); }
    m.run(600000, 20);
    assert.ok(m.b.idleFidgets >= 2);
    assert.deepEqual(told(m), [], 'never');
  });
});

describe('reading a hand (M) and the double tap', () => {
  const turns = m => m.said.filter(l => l.startsWith('turn '));

  test('M 1: every turn it followed is said as it closes, with why it was or was not a twist; M 0 or nothing, never', () => {
    let m = make(SAGE, { draw: false });
    m.hand.start('twist', m.clock.t); m.run(4000, 4);
    assert.deepEqual(turns(m), [], 'said only under M 1');
    m.cmd('M 1');
    assert.equal(m.said.at(-1), 'ok turnlog=1');
    m.hand.start('twist', m.clock.t); m.run(4000, 4);
    assert.equal(turns(m).length, 1, m.said.join(', '));
    assert.match(turns(m)[0], /^turn out=8\d net=-?\d all=1[78]\d ms=1\d\d\d peak=1[89]\d moved=0\.\d\d shook=0 spun=0 twist=1$/);
    m.said.length = 0;
    m.hand.start('spin', m.clock.t); m.run(5000, 4);
    assert.match(turns(m)[0] || '', /^turn out=3\d\d .* shook=0 spun=1 twist=0$/, m.said.join(', '));
    m.said.length = 0;
    m.hand.grab('turn', m.clock.t);
    for (let k = 1; k <= 8; k++) { m.hand.drag(20 * k / 8, 0, m.clock.t); m.run(16, 4); }      // 10 degrees, and left there
    m.hand.release(m.clock.t); m.run(2500, 4);
    assert.deepEqual(turns(m), [], 'under 15 degrees out: not said');
    m.cmd('M 0');
    m.hand.start('twist', m.clock.t); m.run(4000, 4);
    assert.deepEqual(turns(m), []);
  });

  test('a double tap takes a clock put on by hand away, through the rain: unforming, returning, and Sage forming', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(9000);
    assert.equal(m.state(), 'showing');
    m.said.length = 0;
    m.b.sample(1.0); m.run(250); m.b.sample(1.0);
    const back = trace(m, 9000);
    assert.deepEqual(m.said, ['clock off'], 'the taps not told, the clock said off once');
    assert.deepEqual(states(back), ['unforming', 'returning', 'off'], 'never a cut');
    assert.ok(back.includes('off glyph_form'), back.join(' > '));
    assert.equal(m.b.state().playing, 'idle');
  });

  test('one tap leaves a clock put on by hand, and so do two taps too far apart; a double tap ends one that came on by itself', () => {
    let m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(9000);
    m.b.sample(1.0); m.run(900); m.b.sample(1.0); m.run(3000);
    assert.equal(m.state(), 'showing', 'two taps 0.9 s apart are two taps');
    m = make(SAGE, { draw: false });
    m.cmd('C idle 1');
    for (let t = 0; t < 80; t++) { if (t % 15 === 0) m.cmd('h 43200'); if (t === 1 || t === 5) m.cmd('e fidget'); m.run(1000, 20); }
    assert.equal(m.state(), 'showing');
    m.said.length = 0;
    m.b.sample(1.0); m.run(250, 4); m.b.sample(1.0); m.run(9000, 20);
    assert.deepEqual(m.said.filter(l => /^(clock|tap)/.test(l)), ['clock off']);
    assert.equal(m.state(), 'off');
  });

  test('a double tap while Sage shows is what two taps were before: one tap told, nothing more', () => {
    const m = make();
    m.cmd('h 52020');
    m.said.length = 0;
    m.b.sample(1.0); m.run(250); m.b.sample(1.0); m.run(2000);
    assert.deepEqual(m.said, ['tap']);
    assert.equal(m.state(), 'off');
  });
});

describe('hard knocks (on the board, they rattle the cube)', () => {
  // knocks that rattle the cube, as the demo's Knock (0.4 mm at 40 Hz, dying in 35 ms), at these ms from now
  const rattle = t => t < 0 ? 0 : 0.4 * Math.exp(-t / 0.035) * Math.sin(2 * Math.PI * 40 * t);
  const knocks = (m, ...at) => { const t0 = m.clock.t; m.b.feel = ms => reading(s => ({ x: at.reduce((x, a) => x + rattle(s - (t0 + a) / 1000), 0) }), ms / 1000); };

  test('a hard knock that rattles is a tap, never a move', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('M 1'); m.said.length = 0;
    knocks(m, 0); m.run(1500);
    assert.deepEqual(m.said.filter(l => !l.startsWith('jolt')), ['tap']);
    assert.match(m.said.find(l => l.startsWith('jolt')), /^jolt g=\d\.\d\d ms=1\d\d tilt=0 turn=-?0 rest=9999 ring=\d\d as=tap$/);
  });

  test('two hard knocks 250 ms apart, the second while the cube still rattles: a double tap takes the clock away', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('C'); m.run(9000); m.said.length = 0;
    knocks(m, 0, 250); m.run(1500);
    assert.deepEqual(m.said, ['clock off']);
    assert.equal(m.state(), 'unforming');
  });

  test('three hard knocks put the clock on, and none is told as a move', () => {
    const m = make();
    m.cmd('h 43200'); m.said.length = 0;
    knocks(m, 0, 250, 500); m.run(1500);
    assert.deepEqual(m.said, ['tap', 'taps 3', 'clock on']);
  });

  test('a nudge is a move, not a tap', () => {
    const m = make();
    m.cmd('h 43200'); m.said.length = 0;
    m.hand.start('nudge', m.clock.t); m.run(3000);
    assert.equal(m.said.length, 1, m.said.join(', '));
    assert.match(m.said[0], /^moved 0\.\d\d$/);
  });
});

// the hand's readings with knocks (knockShape) added at these clock times
const withKnocks = (m, list) => {
  const feel = ms => m.hand.reading(ms);
  m.b.feel = ms => { const r = [...feel(ms)]; for (const [at, k] of list) r[0] += k(ms - at); return r; };
};
const jolts = m => m.said.filter(l => l.startsWith('jolt'));
const motionTold = m => m.said.filter(l => !l.startsWith('jolt'));

describe('the author\'s knocks on the desk, as the board logged them (all tilt 0)', () => {
  // the jolt line's peak within 10% and its time over the threshold within 6 ms of the board's
  const like = (line, g, over) => {
    const [, pg, pms] = line.match(/^jolt g=(\d\.\d\d) ms=(\d+) tilt=0 turn=-?0 rest=\d+ ring=\d+ as=tap$/) || [];
    assert.ok(pg, line);
    assert.ok(Math.abs(pg - g) <= 0.1 * g && Math.abs(pms - over) <= 6, `${line}, logged g=${g} ms=${over}`);
  };

  test('one knock (1.33 g, 30 ms) is a tap at once', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('M 1'); m.said.length = 0; m.at.length = 0;
    const t0 = m.clock.t + 20;
    withKnocks(m, [[t0, knockShape(1.33, 30)]]); m.run(1500);
    assert.deepEqual(motionTold(m), ['tap']);
    like(jolts(m)[0], 1.33, 30);
    const late = m.at[m.said.indexOf('tap')] - t0;
    assert.ok(late >= 0 && late <= 8, `told ${late} ms after the knock`);
  });

  test('three (1.33 g 30 ms, 1.61 g 29 ms, 2.67 g 31 ms) about 350 ms apart put the clock on', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('M 1'); m.said.length = 0;
    const t0 = m.clock.t + 20;
    withKnocks(m, [[t0, knockShape(1.33, 30)], [t0 + 366, knockShape(1.61, 29)], [t0 + 718, knockShape(2.67, 31)]]); m.run(2000);
    assert.deepEqual(motionTold(m), ['tap', 'taps 3', 'clock on']);
    jolts(m).forEach((l, i) => like(l, [1.33, 1.61, 2.67][i], [30, 29, 31][i]));
  });

  test('his double tap (1.00 g 22 ms, 0.76 g 36 ms) takes the clock away', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('C'); m.run(9000); m.cmd('M 1'); m.said.length = 0;
    const t0 = m.clock.t + 20;
    withKnocks(m, [[t0, knockShape(1.00, 22)], [t0 + 360, knockShape(0.76, 36)]]); m.run(1500);
    assert.deepEqual(motionTold(m), ['clock off']);
    jolts(m).forEach((l, i) => like(l, [1.00, 0.76][i], [22, 36][i]));
  });
});

describe('a cube moved in a hand makes no tap (the author held it by its base and tipped it: six jolts were taps, three the clock)', () => {
  // knocks as a hand jolts the cube: the author's own on the desk, and the ones the board took for taps in his hand
  const JOSTLES = [[1.33, 30], [0.45, 51], [0.28, 17], [1.61, 29], [0.30, 95], [2.67, 31], [1.46, 75], [0.76, 36]];
  const tip = (m, to, ms) => {                              // tip it toward you (positive) or away, by `to` degrees from now, slowly
    const from = m.hand.target.rx, steps = ms / 50;
    for (let k = 1; k <= steps; k++) { m.hand.drag(0, ((from + (to - from) * k / steps) - m.hand.from.rx) * 4, m.clock.t); m.run(50); }
  };

  test('held still and jolted, again and again: every jolt handled, none a tap', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('M 1');
    m.hand.grab('tilt', m.clock.t); m.run(1500); m.said.length = 0;
    const t0 = m.clock.t + 20;
    withKnocks(m, JOSTLES.map(([g, over], i) => [t0 + 900 * i, knockShape(g, over)]));
    m.run(900 * JOSTLES.length + 500);
    assert.deepEqual(motionTold(m).filter(l => /^(tap|taps|clock)/.test(l)), [], m.said.join(', '));
    assert.equal(jolts(m).length, JOSTLES.length, m.said.join(', '));
    for (const l of jolts(m)) assert.match(l, / as=(handled|ignored)$/);   // ignored: under the emulator's threshold
  });

  test('three jolts in a hand 350 ms apart are not three taps: a move', () => {
    const m = make();
    m.cmd('h 43200');
    m.hand.grab('tilt', m.clock.t); m.run(1500); m.said.length = 0;
    const t0 = m.clock.t + 20;
    withKnocks(m, [[t0, knockShape(1.33, 30)], [t0 + 366, knockShape(1.61, 29)], [t0 + 718, knockShape(2.67, 31)]]); m.run(2000);
    assert.equal(m.said.length, 1, m.said.join(', '));
    assert.match(m.said[0], /^moved 2\.\d\d$/);
  });

  test('tipped slowly toward and away, held, rocked and set down, jolted all along as in the take: no tap, and the clock stays off', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('M 1'); m.said.length = 0;
    const t0 = m.clock.t;
    // the take's taps came at 2.0, 6.4, 7.8, 14.9, 34.3 and 43.1 s; set down with two bumps as it settles
    const at = [2000, 6400, 7800, 14900, 34300, 43100];
    withKnocks(m, [...at.map((a, i) => [t0 + a, knockShape(...JOSTLES[i])]), [t0 + 44000, knockShape(1.0, 22)], [t0 + 44250, knockShape(0.76, 36)]]);
    m.hand.grab('tilt', m.clock.t); m.run(1500);
    tip(m, 12, 2000); m.run(7000);                          // toward you, slowly, and held
    tip(m, 0, 2000); m.run(3000);                           // back to the middle
    tip(m, -12, 2000); m.run(6000);                         // away, slowly, and held
    tip(m, 0, 2000); m.run(3000);                           // back
    tip(m, 8, 1000);                                        // toward you again, rocked a little
    for (let k = 0; k < 6; k++) { tip(m, 4, 500); tip(m, 10, 500); }
    tip(m, 0, 1000);
    m.run(Math.max(0, t0 + 43900 - m.clock.t));
    m.hand.release(m.clock.t); m.run(3000);                 // set down, and it settles
    assert.deepEqual(motionTold(m).filter(l => /^(tap|taps|clock)/.test(l)), [], motionTold(m).join(', '));
    assert.equal(m.state(), 'off');
    const seen = jolts(m);
    assert.ok(seen.length >= at.length + 2, seen.join(' | '));
    assert.ok(!seen.some(l => / as=tap$/.test(l)), seen.join(' | '));
  });

  test('the risk taken for taps at once: held perfectly still 1.5 s and knocked sharply, it is a tap, though the hand stirs after it', () => {
    const m = make();
    m.cmd('h 43200'); m.cmd('M 1'); m.run(1000); m.said.length = 0; m.at.length = 0;
    const t0 = m.clock.t + 20, knock = knockShape(1.33, 30);
    // the hand turns it gently (20 degrees a second) for 120 ms once the knock is over
    m.b.feel = ms => { const r = [...m.hand.reading(ms)]; r[0] += knock(ms - t0); if (ms - t0 >= 40 && ms - t0 < 160) r[3] += 20; return r; };
    m.run(1000);
    assert.deepEqual(motionTold(m), ['tap']);
    assert.ok(m.at[m.said.indexOf('tap')] - t0 <= 8, 'at once');
    const [, ring] = jolts(m)[0].match(/ ring=(\d+) as=tap$/) || [];
    assert.ok(ring >= 50, jolts(m)[0]);
  });

  // the board's (a hand rocking it for 14 s): `jolt g=0.18 ms=38 tilt=0 turn=1 rest=1131 ring=2 as=tap`, at its threshold
  const rockThenKnock = (m, rest) => {
    m.cmd('T 0.15'); m.cmd('M 1');
    m.hand.grab('tilt', m.clock.t); m.run(1500);
    tip(m, 8, 1000);
    for (let k = 0; k < 4; k++) { tip(m, 4, 500); tip(m, 10, 500); }
    tip(m, 0, 500);                                         // through level, where its body can settle
    const held = m.hand.reading(m.clock.t).slice(0, 3), g = Math.hypot(...held);
    const knock = knockShape(0.18, 38);
    let t0 = Infinity;                                      // held perfectly still, then knocked along gravity
    m.b.feel = ms => { const k = knock(ms - t0); return [...held.map(v => v * (1 + k / g)), 0, 0, 0]; };
    m.said.length = 0; m.at.length = 0;
    const until = m.clock.t + 5000;
    while (m.clock.t - m.b.mo.restSince < 200 && m.clock.t < until) m.run(4);   // its last stir, once it has settled
    assert.ok(m.clock.t < until, 'it never settled');
    t0 = m.b.mo.restSince + rest;
    m.run(t0 - m.clock.t + 800);
    return t0;
  };

  test('rocked in a hand, then still 1131 ms and knocked at 0.18 g for 38 ms, as on the board: not a tap', () => {
    const m = make();
    m.cmd('h 43200');
    rockThenKnock(m, 1131);
    assert.deepEqual(motionTold(m), [], m.said.join(', '));
    assert.equal(jolts(m).length, 1, m.said.join(', '));
    const [, g, over, rest] = jolts(m)[0].match(/^jolt g=(\d\.\d\d) ms=(\d+) tilt=0 turn=-?\d rest=(\d+) ring=\d+ as=handled$/) || [];
    assert.ok(g && Math.abs(g - 0.18) <= 0.02 && Math.abs(over - 38) <= 6 && Math.abs(rest - 1131) <= 4, jolts(m)[0]);
  });

  test('the same knock after 1.5 s still is a tap, at once', () => {
    const m = make();
    m.cmd('h 43200');
    const t0 = rockThenKnock(m, 1520);
    assert.deepEqual(motionTold(m), ['tap']);
    assert.ok(m.at[m.said.indexOf('tap')] - t0 <= 8, 'at once');
    assert.match(jolts(m)[0], / rest=15\d\d ring=\d+ as=tap$/);
  });

  test('set down and left alone, the cube takes knocks again once it stands still', () => {
    const m = make();
    m.cmd('h 43200');
    m.hand.grab('tilt', m.clock.t); m.run(1500);
    m.hand.release(m.clock.t); m.run(2500); m.said.length = 0;
    const t0 = m.clock.t + 20;
    withKnocks(m, [[t0, knockShape(1.33, 30)]]); m.run(800);
    assert.deepEqual(m.said, ['tap']);
  });
});

describe('a shake', () => {
  // the clock on by hand with no bridge, or as a screen saver with it; then shaken
  for (const [kind, gestureName, line] of [['a short shake', 'shake', 'shake 1.6'], ['a long shake', 'shake-long', 'shake 3.0']]) {
    test(`${kind} takes a clock put on by hand away, through the rain, and does nothing else (no bridge: no dizzy, no dissolve of Sage's own)`, () => {
      const m = make();
      m.cmd('C'); m.run(9000);
      assert.equal(m.state(), 'showing');
      m.said.length = 0;
      m.hand.start(gestureName, m.clock.t);
      const seen = trace(m, 13000);
      assert.deepEqual(m.said.filter(l => /^(shake|clock|tap)/.test(l)), [line, 'clock off']);
      assert.deepEqual(states(seen).filter(s => s !== 'showing'), ['unforming', 'returning', 'off'], seen.join(' > '));
      assert.ok(seen.includes('off glyph_form'), 'Sage forms out of the rain');
      assert.ok(!seen.some(k => /tap_dizzy|glyph_dissolve/.test(k)), `nothing else: ${seen.join(' > ')}`);
      assert.equal(m.b.wokenAt, 0, 'and it does not count as waking it');
    });
  }
  test('a shake takes a screen saver away the same way', () => {
    const m = make(SAGE, { draw: false });
    m.cmd('C idle 1');
    for (let t = 0; t < 80; t++) { if (t % 15 === 0) m.cmd('h 43200'); if (t === 1 || t === 5) m.cmd('e fidget'); m.run(1000, 20); }
    assert.equal(m.state(), 'showing');
    m.said.length = 0;
    m.hand.start('shake-long', m.clock.t);
    const seen = trace(m, 13000);
    assert.deepEqual(m.said.filter(l => /^(shake|clock)/.test(l)), ['shake 3.0', 'clock off']);
    assert.ok(seen.includes('off glyph_form'), seen.join(' > '));
  });
  test('while Sage shows, a shake is as before', () => {
    const m = make();
    m.hand.start('shake', m.clock.t); m.run(2600);
    assert.deepEqual(m.said, ['shake 1.6']);
    assert.equal(m.b.state().playing, 'tap_dizzy', 'no bridge: dizzy');
  });
});

describe('three taps', () => {
  const knocks = (m, gap, n = 3) => { for (let i = 0; i < n; i++) { if (i) m.run(gap); m.b.sample(1.0); m.run(4); } };

  test('while Sage shows: the first answered at once, the third puts the clock on by hand through the dissolve, cutting the answer short', () => {
    const m = make();                                          // no bridge: the board answers the tap itself
    m.b.sample(1.0); m.run(20);
    const answer = m.b.state().playing;
    assert.match(answer, /^tap_/, 'answered at once');
    m.run(230); m.b.sample(1.0); m.run(250); m.b.sample(1.0); m.run(8);
    assert.deepEqual(m.said, ['tap', 'taps 3', 'clock on']);
    assert.equal(m.b.state().playing, 'glyph_dissolve', `the answer (${answer}) cut short`);
    assert.equal(m.b.state().clockFace.by, 'hand');
    const seen = trace(m, 8000);
    assert.deepEqual(states(seen), ['leaving', 'forming', 'showing']);
    m.b.sample(1.0); m.run(1000);
    assert.equal(m.state(), 'showing', 'a single tap leaves it');
  });

  test('with the bridge there, only the first tap is told, then taps 3 and clock on', () => {
    const m = make();
    m.cmd('h 52020'); m.said.length = 0;
    knocks(m, 300);
    assert.deepEqual(m.said, ['tap', 'taps 3', 'clock on']);
  });

  test('two quick taps, or three too slow, do not put it on', () => {
    let m = make();
    m.cmd('h 52020'); m.said.length = 0;
    knocks(m, 300, 2); m.run(2000);
    assert.deepEqual(m.said, ['tap']);
    m = make();
    m.cmd('h 52020'); m.said.length = 0;
    knocks(m, 800); m.run(2000);
    assert.deepEqual(m.said, ['tap', 'tap', 'tap'], 'three taps, each told');
    assert.equal(m.state(), 'off');
  });

  test('three taps while the clock shows: the second takes it away, the third starts a run of its own', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(9000); m.said.length = 0;
    knocks(m, 300);
    assert.deepEqual(m.said, ['clock off']);
    const back = trace(m, 9000);
    assert.deepEqual(states(back), ['unforming', 'returning', 'off']);
  });
});

describe('what the clock owes Sage, and the knocks that took it away', () => {
  test('a soft knock 360 ms after a double tap took the clock away is no third tap', () => {
    const m = make();
    m.cmd('h 52020'); m.cmd('C'); m.run(9000); m.said.length = 0;
    m.b.sample(1.0); m.run(250); m.b.sample(1.0); m.run(360); m.b.sample(0.4); m.run(2000);
    assert.deepEqual(m.said, ['clock off']);
  });
  test('the bridge back while a clock shows: Sage says hello when it comes back from the clock', () => {
    const m = make(SAGE, { draw: false });
    m.cmd('h 43200'); m.cmd('C'); m.run(62000, 20);
    assert.equal(m.b.state().offline, true);
    m.said.length = 0;
    m.cmd('h 43262'); m.run(2000, 20);
    assert.deepEqual(m.said, ['resync']);
    assert.equal(m.state(), 'showing', 'no hello while the clock shows');
    m.cmd('C');
    const back = trace(m, 12000);
    assert.ok(back.indexOf('off hello') > back.indexOf('off glyph_form'), back.join(' > '));
  });
  test('an act that takes a screen saver away plays once Sage is back', () => {
    const m = make(SAGE, { draw: false });
    m.cmd('C idle 1');
    for (let t = 0; t < 80; t++) { if (t % 15 === 0) m.cmd('h 43200'); if (t === 1 || t === 5) m.cmd('e fidget'); m.run(1000, 20); }
    assert.equal(m.state(), 'showing');
    m.said.length = 0;
    m.cmd('e tap_hello');
    assert.deepEqual(m.said, ['clock off', 'ok after the clock']);
    const back = trace(m, 12000);
    assert.ok(back.indexOf('off tap_hello') > back.indexOf('off glyph_form'), back.join(' > '));
  });
});

describe('the time changing (sheet 27)', () => {
  // the clock on by hand at a time of day, then on until the next change starts (or `ms` passes)
  const showing = (time, opts) => { const m = make(SAGE, opts); m.cmd('h ' + time); m.cmd('C'); return m; };
  const untilChange = (m, ms = 70000) => { for (let i = 0; i < ms && !m.b.state().clockChange; i += 4) m.run(4); return m.b.state().clockChange; };
  // a picture's place: the columns and rows of look C's four places
  const placeOf = k => { const c = k % 30, r = Math.floor(k / 30); return (r >= 16 ? 2 : 0) + (c >= 15 ? 1 : 0); };

  test('when the minute changes only the places that change move, in about 0.8 s, and the colon stays', () => {
    const m = showing(52071);                                   // 14:27:51: it shows by 14:28
    assert.ok(untilChange(m, 12000), 'a change at 14:28');
    const c = m.b.moving, sh = m.b.clockShown;
    assert.deepEqual(sh.still, [1, 4, 2, clockface.NONE], 'the hours and the minutes\' tens stay');
    assert.ok(c.nFrom > 20 && c.nTo > 20);
    assert.ok([...c.from.subarray(0, c.nFrom), ...c.to.subarray(0, c.nTo)].every(k => placeOf(k) === 3), 'only the minutes\' units move');
    assert.equal(greenCells(m.b.face).length, 4, 'the colon in the picture that stays');
    const started = m.clock.t;
    while (m.b.state().clockChange) m.run(4);
    const took = m.clock.t - started;
    assert.ok(took >= 740 && took <= 880, `it took ${took} ms (20 of the rain's ticks, on twos)`);
    assert.deepEqual(m.b.clockShown.chars, [1, 4, 2, 8]);
    assert.equal(m.b.clockShown.still, null, 'whole again');
  });

  test('each minute one of the three ways, never the same twice running', () => {
    let seed = 7;
    const random = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
    const m = showing(52071, { draw: false, random }), ways = [];
    m.run(8000, 20);
    for (let i = 0; i < 12 * 60000; i += 20) { m.run(20, 20); const w = m.b.state().clockChange; if (w && w !== ways.at(-1)?.w) ways.push({ w, t: m.clock.t }); else if (!w && ways.length && ways.at(-1).w) ways.push({ w: null }); }
    const seen = ways.filter(x => x.w).map(x => x.w);
    assert.ok(seen.length >= 11, `${seen.length} changes`);
    assert.ok(seen.every(w => ['particles', 'rain', 'decode'].includes(w)), seen.join(' '));
    assert.ok(seen.every((w, i) => !i || w !== seen[i - 1]), `never twice running: ${seen.join(' ')}`);
    assert.equal(new Set(seen).size, 3, 'all three');
  });

  test('on the hour, the particles at their biggest, for longer', () => {
    const m = showing(50391);                                   // 13:59:51
    assert.equal(untilChange(m, 12000), 'hour');
    assert.deepEqual(m.b.clockShown.still, [1, clockface.NONE, clockface.NONE, clockface.NONE], '13:59 to 14:00');
    m.run(1000);
    assert.equal(m.b.state().clockChange, 'hour', 'still going after a second');
    m.run(300);
    assert.equal(m.b.state().clockChange, null);
  });

  test('at night (the green ink), the rain, slower and softer', () => {
    const m = showing(7191);                                    // 01:59:51, the hour too: the night wins
    m.cmd('s night');
    assert.equal(untilChange(m, 12000), 'night');
    m.run(400);
    assert.equal(m.b.clockShown.ink, 'green');
    m.run(600);
    assert.equal(m.b.state().clockChange, 'night', 'still going after a second (1.17 s in all, against 0.83)');
  });

  test('a new look, or the time it did not know, is no change of the time', () => {
    const m = showing(52011);                                   // 14:26:51
    m.run(8000);
    m.cmd('C a'); m.run(500);
    assert.equal(m.b.state().clockChange, null, 'a new look shows at once');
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
