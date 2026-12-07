// Every input the board answers to, in every state it can be in, with Sage's art on the fake clock: one test a cell,
// named "<input> / <state>", so a failure names the interaction that broke. A cell where nothing should happen is a
// test too. The board is emulator/board.mjs, which is firmware/src/main.cpp line for line.

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Board } from '../board.mjs';
import { inflate } from '../inflate-node.mjs';
import { Hand, knockShape } from '../gestures.mjs';

const SAGE = new Uint8Array(readFileSync(new URL('../../firmware/data/sage.bin', import.meta.url)));

function make() {
  const clock = { t: 0 }, said = [];
  const b = new Board({ millis: () => clock.t, micros: () => clock.t * 1000, random: () => 0, say: l => said.push(l), inflate });
  const hand = new Hand();
  b.feel = ms => hand.reading(ms);
  b.drawFrame = () => {}; b.drawClock = () => {}; b.drawOverlay = () => {};
  b.setup(SAGE);
  const run = (ms, step = 20) => { for (let i = 0; i < ms; i += step) { clock.t += step; b.loop(); } };
  const cmd = line => { b.receive(line + '\n'); run(4, 4); };
  run(5000);
  return { b, clock, said, hand, run, cmd };
}
const st = m => m.b.state();
const clockState = m => st(m).clockFace.state;
// what the board said that a cell is about (the turn reports are not on)
const told = m => m.said.slice();

// ---------- the states (columns): each leaves the board there, with what it said forgotten ----------
const heard = (m, time = 43200) => m.cmd('h ' + time);
const STATES = {
  'idle': m => { heard(m); m.run(2000); },
  'working': m => { heard(m); m.cmd('s working'); m.run(3000); },
  'waiting on you': m => { heard(m); m.cmd('s alert'); m.run(3000); },
  'another mood (done)': m => { heard(m); m.cmd('s done'); m.run(3000); },
  'asleep at night': m => { heard(m, 7100); m.cmd('s night'); m.run(3000); },
  'offline': m => { m.run(2000); },
  'offline, asleep at night': m => { heard(m, 7100); m.run(62000); },
  'an act playing': m => { heard(m); m.cmd('e holo_tests'); m.run(500); },
  'a mood changing': m => { heard(m); m.cmd('s working'); m.run(60, 4); },
  'the clock by hand': m => { heard(m); m.cmd('C'); m.run(9000); },
  'the clock by itself': m => {
    m.cmd('C idle 1');
    for (let s = 0; s < 75; s++) { if (s % 15 === 0) heard(m); if (s === 1 || s === 5) m.cmd('e fidget'); m.run(1000); }
  },
  'the clock coming': m => { heard(m); m.cmd('C'); m.run(300, 4); },
  'the clock going': m => { heard(m); m.cmd('C'); m.run(9000); m.cmd('C'); m.run(300, 4); },
  'the demo': m => { heard(m); m.cmd('s demo'); m.run(1000); },
};
const COLUMNS = Object.keys(STATES);
const SAGE_ONLINE = ['idle', 'working', 'waiting on you', 'another mood (done)', 'asleep at night', 'an act playing', 'a mood changing', 'the demo'];
const OFFLINE = ['offline', 'offline, asleep at night'];
const CLOCKS = ['the clock by hand', 'the clock by itself', 'the clock coming', 'the clock going'];

// ---------- the inputs (rows) ----------
const tapAt = (m, ...gaps) => { m.b.sample(1.0); for (const g of gaps) { m.run(g, 4); m.b.sample(1.0); } };
const gesture = name => m => { assert.ok(m.hand.start(name, m.clock.t), name); };

// a cell's expectation: what it said (exact, strings or patterns), and checks of the state after
function expectCell({ said, then }) {
  return m => {
    if (said) {
      const got = told(m);
      assert.equal(got.length, said.length, `said ${JSON.stringify(got)}`);
      said.forEach((w, i) => (w instanceof RegExp ? assert.match(got[i], w) : assert.equal(got[i], w)));
    }
    if (then) then(m);
  };
}
const clockIs = (...s) => m => assert.ok(s.includes(clockState(m)), `the clock ${clockState(m)}, not ${s.join(' or ')}`);
const playing = re => m => assert.match(st(m).playing, re, `playing ${st(m).playing}`);
const targetIs = mood => m => assert.equal(st(m).target, mood);
const all = (...fs) => m => fs.forEach(f => f(m));

// per row: how the input is given, how long the board then runs, and each state's cell (absent: an empty cell)
const ROWS = [];
function row(name, act, ms, cells) { ROWS.push({ name, act, ms, cells }); }
const each = (cols, spec) => Object.fromEntries(cols.map(c => [c, spec]));

const MOVED = (g) => new RegExp(`^moved ${g.replace('.', '\\.')}\\d+$`);

// one tap
row('a tap', m => tapAt(m), 400, {
  ...each(SAGE_ONLINE, { said: ['tap'], then: m => { if (st(m).mode !== 'demo') assert.doesNotMatch(st(m).playing, /^tap_/, 'the mind answers, not the board'); } }),
  'offline': { said: ['tap'], then: playing(/^tap_/) },
  'offline, asleep at night': { said: ['tap'], then: targetIs('idle') },
  'the clock by hand': { said: [], then: clockIs('showing') },
  'the clock by itself': { said: ['clock off'], then: clockIs('unforming') },
  'the clock coming': { said: [], then: clockIs('leaving', 'forming') },
  'the clock going': { said: [], then: clockIs('unforming', 'returning', 'off') },
});
row('two taps', m => tapAt(m, 250), 400, {
  ...each(SAGE_ONLINE, { said: ['tap'] }),
  'offline': { said: ['tap'], then: playing(/^tap_/) },
  'offline, asleep at night': { said: ['tap'], then: targetIs('idle') },
  'the clock by hand': { said: ['clock off'], then: clockIs('unforming') },
  'the clock by itself': { said: ['clock off'], then: clockIs('unforming') },
  'the clock coming': { said: ['clock off'], then: m => assert.equal(st(m).clockFace.on, false) },
  'the clock going': { said: [], then: clockIs('unforming', 'returning', 'off') },
});
row('three taps', m => tapAt(m, 250, 250), 400, {
  ...each(['idle', 'waiting on you', 'another mood (done)', 'asleep at night', 'working', 'a mood changing'], { said: ['tap', 'taps 3', 'clock on'], then: clockIs('leaving') }),
  'an act playing': { said: ['tap', 'taps 3', 'clock on'], then: all(clockIs('leaving'), playing(/^glyph_dissolve$/)) },
  'the demo': { said: ['tap', 'taps 3', 'clock on'], then: clockIs('leaving', 'forming') },
  'offline': { said: ['tap', 'taps 3', 'clock on'], then: all(clockIs('leaving'), playing(/^glyph_dissolve$/)) },
  'offline, asleep at night': { said: ['tap', 'taps 3', 'clock on'], then: clockIs('leaving') },
  // the knocks that took the clock away start the run over: the third is a first, and adds nothing
  'the clock by hand': { said: ['clock off'], then: clockIs('unforming') },
  'the clock by itself': { said: ['clock off'], then: clockIs('unforming') },
  'the clock coming': { said: ['clock off'], then: m => assert.equal(st(m).clockFace.on, false) },
  'the clock going': { said: ['taps 3'], then: m => assert.equal(st(m).clockFace.on, false) },
});
// a hard knock that rattles the cube (the demo's Knock): a tap, as a click is, never a move
row('a hard knock', gesture('knock'), 600, {
  ...each(SAGE_ONLINE, { said: ['tap'] }),
  'offline': { said: ['tap'], then: playing(/^tap_/) },
  'offline, asleep at night': { said: ['tap'], then: targetIs('idle') },
  'the clock by hand': { said: [], then: clockIs('showing') },
  'the clock by itself': { said: ['clock off'], then: clockIs('unforming') },
  'the clock coming': { said: [], then: clockIs('leaving', 'forming') },
  'the clock going': { said: [], then: clockIs('unforming', 'returning', 'off') },
});
// a knock on a cube held in a hand (picked up, held still a moment, knocked as the author knocks the desk): never a
// tap, and too short to be told as a move
const heldKnock = m => {
  m.tapsBefore = st(m).taps;
  m.hand.grab('tilt', m.clock.t); m.run(1000);
  const t0 = m.clock.t + 20, k = knockShape(1.33, 30), feel = m.b.feel;
  m.b.feel = ms => { const r = [...feel(ms)]; r[0] += k(ms - t0); return r; };
};
const noTap = m => assert.equal(st(m).taps, m.tapsBefore, 'no tap counted');
row('a knock on a held cube', heldKnock, 600, {
  ...each([...SAGE_ONLINE, ...OFFLINE], { said: [], then: noTap }),
  'the clock by hand': { said: [], then: all(noTap, clockIs('showing')) },
  'the clock by itself': { said: [], then: all(noTap, clockIs('showing')) },
  'the clock coming': { said: [], then: all(noTap, clockIs('leaving', 'forming', 'showing')) },
  'the clock going': { said: [], then: all(noTap, clockIs('unforming', 'returning', 'off')) },
});
// a nudge: a move, out and back told once
row('a nudge', gesture('nudge'), 3000, {
  ...each([...SAGE_ONLINE, 'offline', 'the clock by hand', 'the clock coming', 'the clock going'], { said: [MOVED('0.')] }),
  'offline, asleep at night': { said: [MOVED('0.')], then: m => assert.ok(m.b.wokenAt > 0 && st(m).target === 'idle', `woken (${st(m).playing})`) },
  'the clock by itself': { said: [MOVED('0.'), 'clock off'], then: clockIs('unforming', 'returning', 'off') },
});
// moves: told as moves; Sage's body answers while Sage shows; on its own the board wakes, crosser the harder
function moveRow(name, g, asleepAct, gestureName, ms) {
  const twice = [MOVED(g), MOVED(g)];
  row(name, gesture(gestureName), ms, {
    ...each(SAGE_ONLINE, { said: twice }),
    'offline': { said: twice },
    'offline, asleep at night': { said: twice, then: m => assert.ok(m.b.wokenAt > 0 && st(m).target === 'idle', `woken (${st(m).playing})`) },
    'the clock by hand': { said: twice, then: all(clockIs('showing'), m => assert.equal(m.b.balancing, false)) },
    'the clock by itself': { said: [MOVED(g), 'clock off', MOVED(g)], then: clockIs('unforming', 'returning', 'off') },
    'the clock coming': { said: twice },
    'the clock going': { said: twice },
  });
}
moveRow('a tilt', '0.1', 'cam_wake', 'tilt-left', 3400);
moveRow('a tip toward you', '0.1', 'cam_wake', 'tip-toward', 3400);
moveRow('a tip away', '0.1', 'cam_wake', 'tip-away', 3400);
moveRow('a slide', '0.6', 'tap_dizzy', 'slide', 4500);
// shakes and the spin: told; on its own the board answers itself (dizzy, or into the rain from 3 s)
// a shake (short or long) also takes either clock away, the way back, and does nothing else then; a spin does not
function shakeRow(name, line, offlineAct, gestureName, ms, takesClock) {
  const gone = m => { assert.equal(st(m).clockFace.on, false); assert.ok(!m.seen.includes(offlineAct === 'glyph_dissolve' ? 'tap_dizzy' : offlineAct), m.seen.join(' > ')); };
  row(name, gesture(gestureName), ms, {
    ...each(SAGE_ONLINE, { said: [line] }),
    'offline': { said: [line], then: m => assert.ok(m.seen.includes(offlineAct), m.seen.join(' > ')) },
    'offline, asleep at night': { said: [line], then: m => assert.ok(m.seen.includes(offlineAct), m.seen.join(' > ')) },
    'the clock by hand': takesClock ? { said: [line, 'clock off'], then: all(clockIs('unforming', 'returning', 'off'), gone) } : { said: [line], then: clockIs('showing') },
    'the clock by itself': { said: [line, 'clock off'], then: clockIs('unforming', 'returning', 'off') },
    'the clock coming': takesClock ? { said: [line, 'clock off'], then: gone } : { said: [line] },
    'the clock going': { said: [line] },
  });
}
shakeRow('a short shake', 'shake 1.6', 'tap_dizzy', 'shake', 2600, true);
shakeRow('a long shake', 'shake 3.0', 'glyph_dissolve', 'shake-long', 4200, true);
shakeRow('a spin', /^spun (0\.9|1\.0)$/, 'tap_dizzy', 'spin', 5000, false);     // 0.9 or 1.0 by what the filter learned before
row('a twist', gesture('twist'), 3000, {
  ...each([...SAGE_ONLINE, ...OFFLINE], { said: ['twist 89', 'clock on'], then: m => assert.equal(st(m).clockFace.on, true) }),
  'an act playing': { said: ['twist 89', 'clock on'], then: all(playing(/^glyph_dissolve$/), clockIs('leaving')) },   // the act cut short, as three taps do
  'the clock by hand': { said: ['twist 89', 'clock off'], then: clockIs('unforming') },
  'the clock by itself': { said: ['twist 89', 'clock off'], then: clockIs('unforming') },
  'the clock coming': { said: ['twist 89', 'clock off'] },
  'the clock going': { said: ['twist 89', 'clock on'], then: m => assert.equal(st(m).clockFace.on, true) },
});
// the bridge's commands
const OK = /^ok mode=/, RESYNC = 'resync';
row('s <mood>', m => m.cmd(['working', 'a mood changing'].includes(m.column) ? 's idle' : 's working'), 600, {
  ...each(['idle', 'waiting on you', 'another mood (done)', 'asleep at night', 'an act playing', 'the demo'], { said: [/^ok mode=direct target=working /], then: targetIs('working') }),
  'working': { said: [/^ok mode=direct target=idle /], then: targetIs('idle') },
  'a mood changing': { said: [/^ok mode=direct target=idle /], then: targetIs('idle') },
  ...each(OFFLINE, { said: [RESYNC, /^ok mode=direct target=working /], then: targetIs('working') }),
  'the clock by hand': { said: [/^ok mode=direct target=working /], then: all(targetIs('working'), clockIs('showing')) },
  'the clock by itself': { said: [/^ok mode=direct target=working /, 'clock off'], then: clockIs('unforming') },
  'the clock coming': { said: [/^ok mode=direct target=working /], then: clockIs('leaving', 'forming') },
  'the clock going': { said: [/^ok mode=direct target=working /] },
});
row('s demo', m => m.cmd('s demo'), 600, {
  ...each([...SAGE_ONLINE, 'the clock by hand', 'the clock coming', 'the clock going'], { said: [/^ok mode=demo /], then: m => assert.equal(st(m).mode, 'demo') }),
  ...each(OFFLINE, { said: [RESYNC, /^ok mode=demo /] }),
  'the clock by itself': { said: [/^ok mode=demo /, 'clock off'] },
});
row('e <act>', m => m.cmd('e tap_hello'), 600, {
  ...each(SAGE_ONLINE, { said: [/^ok mode=direct /] }),
  ...each(OFFLINE, { said: [RESYNC, /^ok mode=direct /] }),
  ...each(['the clock by hand', 'the clock coming', 'the clock going'], { said: ['err the clock is showing'] }),
  'the clock by itself': { said: ['clock off', 'ok after the clock'], then: clockIs('unforming') },   // played once Sage is back
});
row('C', m => m.cmd('C'), 600, {
  ...each(SAGE_ONLINE, { said: [/^ok clock=on look=c idle=3 time=\d\d:\d\d$/], then: clockIs('leaving', 'forming') }),
  'an act playing': { said: [/^ok clock=on /], then: all(clockIs('leaving'), playing(/^glyph_dissolve$/)) },   // the act cut short
  'offline': { said: [RESYNC, 'ok clock=on look=c idle=3 time=--:--'], then: clockIs('leaving') },
  'offline, asleep at night': { said: [RESYNC, /^ok clock=on look=c idle=3 time=01:59$/], then: clockIs('leaving') },
  'the clock by hand': { said: [/^ok clock=off /], then: clockIs('unforming') },
  'the clock by itself': { said: [/^ok clock=off /], then: clockIs('unforming') },
  'the clock coming': { said: [/^ok clock=off /] },
  'the clock going': { said: [/^ok clock=on /] },
});
row('C <look>', m => m.cmd('C a'), 600, {
  ...each([...SAGE_ONLINE, ...CLOCKS], { said: [/^ok clock=\w+ look=a /], then: m => assert.equal(st(m).clockFace.look, 'a') }),
  ...each(OFFLINE, { said: [RESYNC, /^ok clock=off look=a /] }),
});
row('C idle <minutes>', m => m.cmd('C idle 5'), 600, {
  ...each([...SAGE_ONLINE, ...CLOCKS], { said: [/^ok clock=\w+ look=c idle=5 /] }),
  ...each(OFFLINE, { said: [RESYNC, /^ok clock=off look=c idle=5 /] }),
});
row('nap (the bridge asks for night)', m => m.cmd('s night'), 600, {
  ...each(['idle', 'working', 'waiting on you', 'another mood (done)', 'an act playing', 'a mood changing', 'the demo'], { said: [/^ok mode=direct target=night /], then: targetIs('night') }),
  'asleep at night': { said: [/^ok mode=direct target=night /], then: targetIs('night') },
  'offline': { said: [RESYNC, /^ok mode=direct target=night /] },
  'offline, asleep at night': { said: [RESYNC, /^ok mode=direct target=night /] },
  'the clock by hand': { said: [/target=night /], then: clockIs('showing') },
  'the clock by itself': { said: [/target=night /, 'clock off'], then: clockIs('unforming') },
  'the clock coming': { said: [/target=night /] },
  'the clock going': { said: [/target=night /] },
});
row('h (the bridge\'s heartbeat)', m => heard(m), 600, {
  ...each([...SAGE_ONLINE, ...CLOCKS], { said: [] }),
  'offline': { said: [RESYNC], then: m => assert.equal(st(m).offline, false) },
  'offline, asleep at night': { said: [RESYNC], then: m => assert.equal(st(m).offline, false) },
});
row('the bridge silent for a minute', m => {}, 66000, {
  ...each(['idle', 'working', 'waiting on you', 'another mood (done)', 'a mood changing', 'the clock going'], { said: [], then: m => {
    assert.equal(st(m).offline, true); assert.ok(m.seen.includes('glyph_dissolve') && m.seen.includes('glyph_form'), m.seen.join(' > ')); assert.equal(st(m).target, 'idle');
  } }),
  'asleep at night': { said: [], then: m => { assert.equal(st(m).offline, true); assert.ok(!m.seen.includes('glyph_dissolve'), m.seen.join(' > ')); } },
  'an act playing': { said: [], then: m => { assert.equal(st(m).offline, true); assert.ok(m.seen.indexOf('glyph_dissolve') > m.seen.indexOf('holo_tests'), m.seen.join(' > ')); } },
  'the demo': { said: [], then: m => { assert.equal(st(m).offline, true); assert.equal(st(m).mode, 'demo'); } },
  ...each(['the clock by hand', 'the clock by itself'], { said: [], then: m => { assert.equal(st(m).offline, true); assert.ok(!m.seen.includes('glyph_dissolve'), m.seen.join(' > ')); assert.equal(clockState(m), 'showing'); } }),
  'the clock coming': { said: [], then: m => { assert.equal(st(m).offline, true); assert.equal(m.seen.filter(p => p === 'glyph_dissolve').length, 1, 'only the clock\'s own dissolve'); assert.equal(clockState(m), 'showing'); } },
});

// ---------- a new program asking (POST /update/ask): the question covers the glass for 30 s ----------
// Three taps by hand say yes; nothing else from a hand is answered or told; the bridge's commands act underneath.
const ASKING = 'a new program asking';
const askIs = (state, taps) => m => { const a = st(m).ask; assert.equal(a.state, state); if (taps !== undefined) assert.equal(a.taps, taps); };
const untouched = all(askIs('waiting'), m => assert.equal(st(m).clockFace.on, false));
const ASK_CELLS = {
  'a tap': { said: [], then: askIs('waiting', 1) },
  'two taps': { said: [], then: askIs('waiting', 2) },
  'three taps': { said: ['update confirmed'], then: all(askIs('yes'), m => assert.equal(st(m).clockFace.on, false)) },
  'a hard knock': { said: [], then: askIs('waiting') },
  'a knock on a held cube': { said: [], then: askIs('waiting', 0) },
  'a nudge': { said: [], then: untouched },
  'a tilt': { said: [], then: untouched },
  'a tip toward you': { said: [], then: untouched },
  'a tip away': { said: [], then: untouched },
  'a slide': { said: [], then: untouched },
  'a short shake': { said: [], then: untouched },
  'a long shake': { said: [], then: untouched },
  'a spin': { said: [], then: untouched },
  'a twist': { said: [], then: untouched },
  's <mood>': { said: [/^ok mode=direct target=working /], then: all(askIs('waiting'), targetIs('working')) },
  's demo': { said: [/^ok mode=demo /], then: askIs('waiting') },
  'e <act>': { said: [/^ok mode=direct /], then: askIs('waiting') },
  'C': { said: [/^ok clock=on /], then: askIs('waiting') },
  'C <look>': { said: [/^ok clock=off look=a /], then: askIs('waiting') },
  'C idle <minutes>': { said: [/^ok clock=off look=c idle=5 /], then: askIs('waiting') },
  'nap (the bridge asks for night)': { said: [/^ok mode=direct target=night /], then: all(askIs('waiting'), targetIs('night')) },
  "h (the bridge's heartbeat)": { said: [], then: askIs('waiting') },
  'the bridge silent for a minute': { said: ['update refused: no three taps on the glass within 30 s'], then: m => { assert.equal(st(m).ask.state, 'no'); assert.equal(st(m).offline, true); } },
};
STATES[ASKING] = m => { heard(m); m.run(2000); m.b.onAsk(); m.run(100); };
COLUMNS.push(ASKING);
for (const r of ROWS) {
  assert.ok(ASK_CELLS[r.name], `a cell for ${r.name} while a new program asks`);
  r.cells[ASKING] = ASK_CELLS[r.name];
}

// ---------- one test a cell ----------
for (const r of ROWS) describe(r.name, () => {
  for (const col of COLUMNS) {
    const spec = r.cells[col];
    if (!spec) continue;
    test(`${r.name} / ${col}`, () => {
      const m = make();
      m.column = col;
      STATES[col](m);
      m.said.length = 0;
      m.seenAtStart = clockState(m);
      r.act(m);
      m.seen = [st(m).playing];
      for (let i = 0; i < r.ms; i += 20) { m.run(20); const p = st(m).playing; if (m.seen.at(-1) !== p) m.seen.push(p); }
      expectCell(spec)(m);
    });
  }
});

// ---------- the commands that answer the same in every state, and change nothing shown ----------
describe('commands that change nothing shown', () => {
  const same = (line, reply) => {
    for (const col of ['idle', 'the clock by hand']) test(`${line.split(' ')[0]} / ${col}`, () => {
      const m = make();
      STATES[col](m);
      m.said.length = 0;
      const before = { target: st(m).target, clock: clockState(m), mode: st(m).mode };
      m.cmd(line); m.run(200);
      assert.match(m.said.join('\n'), reply);
      assert.deepEqual({ target: st(m).target, clock: clockState(m), mode: st(m).mode }, before);
    });
  };
  same('o 1 2 0', /^ok overlay working=1 waiting=2 unseen=0$/);
  same('c 3D8BFF', /^ok colour 3D8BFF$/);
  same('T 0.5', /^ok threshold=0\.50g$/);
  same('i', /^ok imu=on peak=\d\.\d\dg taps=\d+ threshold=\d\.\d\dg$/);
  same('g', /^ok up=/);
  same('?', /^ok mode=direct /);
  same('M 1', /^ok turnlog=1$/);
  same('W', /^ok wifi=off$/);
  same('Z', /^err unknown command$/);
  test('C idle 0 / the clock by itself: the clock showing goes too', () => {
    const m = make();
    STATES['the clock by itself'](m); m.said.length = 0;
    m.cmd('C idle 0'); m.run(500);
    assert.equal(m.said.length, 2); assert.equal(m.said[0], 'clock off'); assert.match(m.said[1], /^ok clock=off look=c idle=0 time=12:0\d$/);
    assert.equal(clockState(m), 'unforming');
  });
  test('X 2, X 3 / idle and the clock by hand: two and three taps given by a command', () => {
    let m = make();
    STATES.idle(m); m.said.length = 0;
    m.cmd('X 3'); m.run(200);
    assert.deepEqual(m.said, ['tap', 'taps 3', 'clock on']);
    m = make();
    STATES['the clock by hand'](m); m.said.length = 0;
    m.cmd('X 2'); m.run(200);
    assert.deepEqual(m.said, ['clock off']);
  });
  test('X / idle: a tap given by a command, past the run of knocks', () => {
    const m = make();
    STATES.idle(m); m.said.length = 0;
    m.cmd('X'); m.run(100); m.cmd('X'); m.run(100); m.cmd('X'); m.run(100);
    assert.deepEqual(m.said, ['tap', 'tap', 'tap'], 'three Xs are three taps, never three taps running');
  });
});
