// The mind on a fake clock and a seeded random: the table, priorities, cooldowns, no repeats, weights, acts the art
// lacks, its patience (the website's) running out into each of its outcomes, and its battery.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Mind, TOUCH, CHARGING, BREATH } from '../mind.mjs';
import { loadSite } from '../site.mjs';
import { readArt } from '../art.mjs';
import { PRIORITY, REACTIONS, RECENT, SIGNALS } from '../table.mjs';

const ROOT = join(import.meta.dirname, '..', '..');
const SAGE_BIN = join(ROOT, 'firmware', 'data', 'sage.bin');
const site = loadSite();
const TABLE = [...new Set(Object.values(REACTIONS).flatMap((r) => Object.keys(r.acts)))];

/** A seeded random (mulberry32), so a failing run can be read again. */
function seeded(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** A mind whose art holds every act of the table, each three seconds long, unless told otherwise. */
function mindWith(acts = Object.fromEntries(TABLE.map((a) => [a, 3])), seed = 1) {
  const m = new Mind({ site, random: seeded(seed) });
  m.know(acts);
  return m;
}
const T0 = 1_763_300_000;

test('every act in the table is one of Sage\'s acts', () => {
  const acts = readFileSync(join(ROOT, 'design', 'sage-acts.js'), 'utf8');
  for (const a of TABLE) assert.ok(acts.includes(`"${a}"`), `${a} is not in design/sage-acts.js`);
});

test('the table is data the engine can trust: its signals, priorities and weights', () => {
  for (const [name, r] of Object.entries(REACTIONS)) {
    for (const p of r.on || []) assert.ok(Object.hasOwn(SIGNALS, p.signal), `${name} answers ${p.signal}, not a signal of the vocabulary`);
    assert.ok(Object.hasOwn(PRIORITY, r.priority), name);
    assert.ok(r.cooldown >= 0 && typeof r.what === 'string', name);
    for (const w of Object.values(r.acts)) assert.ok(w > 0, name);
  }
});

test('a new reaction is one entry in the table, and no code', () => {
  REACTIONS.lint_ok = { on: [{ signal: 'lint', ok: true }], what: 'a clean lint', priority: 'work', cooldown: 60, acts: { fidget_mark: 1 } };
  try {
    assert.deepEqual(mindWith().signal({ signal: 'lint', ok: true, now: T0, mood: 'working' }), { play: 'fidget_mark', why: 'a clean lint' });
  } finally {
    delete REACTIONS.lint_ok;
  }
  assert.match(mindWith().signal({ signal: 'lint', ok: true, now: T0 }).why, /nothing in the table for a linter ran/);
});

test('each signal plays one of its reaction\'s acts', () => {
  const cases = [
    [{ signal: 'tests', ok: false }, 'tests_fail'], [{ signal: 'tests', ok: true }, 'done'], [{ signal: 'done', busy: false }, 'done'],
    [{ signal: 'build', ok: true }, 'build_ok'], [{ signal: 'build', ok: false }, 'build_fail'], [{ signal: 'push', ok: true }, 'push'],
    [{ signal: 'deploy', ok: true }, 'deploy'], [{ signal: 'conflict' }, 'conflict'], [{ signal: 'compact' }, 'compact'],
    [{ signal: 'hello' }, 'hello'], [{ signal: 'waiting' }, 'waiting'], [{ signal: 'tap' }, 'tap'],
    [{ signal: 'idle', around: true }, 'idle'], [{ signal: 'idle', around: false }, 'idle_away'],
    [{ signal: 'busy', around: true }, 'busy'], [{ signal: 'busy', around: false }, 'busy_away'],
  ];
  for (const [s, reaction] of cases) {
    const d = mindWith().signal({ ...s, now: T0, mood: 'idle' });
    assert.ok(d.play in REACTIONS[reaction].acts, `${JSON.stringify(s)} played ${d.play}`);
    assert.equal(typeof d.why, 'string');
  }
});

test('what has no reaction, or is not a moment for one, plays nothing and says why', () => {
  const m = mindWith();
  for (const [s, why] of [
    [{ signal: 'done', busy: true }, /other work/], [{ signal: 'push', ok: false }, /push that failed/],
    [{ signal: 'rollback' }, /rollback/], [{ signal: 'lint', ok: true }, /linter/], [{ signal: 'what' }, /not a signal/],
    [{ signal: 'tests', ok: false, mood: 'alert' }, /needs you/], [{ signal: 'idle', mood: 'night' }, /asleep/],
    [{ signal: 'hello', mood: 'meeting' }, /meeting/],
  ]) {
    const d = m.signal({ now: T0, ...s });
    assert.equal(d.play, undefined, JSON.stringify(s));
    assert.match(d.why, why);
  }
  assert.ok(m.signal({ signal: 'waiting', now: T0, mood: 'alert' }).play, 'looking at you is what it does while it needs you');
  assert.ok(m.signal({ signal: 'tap', now: T0, mood: 'night' }).play, 'a tap wakes it');
});

test('nothing is chosen before the art is known', () => {
  const m = new Mind({ site });
  assert.match(m.signal({ signal: 'tests', ok: false, now: T0 }).why, /art is not known/);
});

test('the committed art is read through the emulator\'s parser, and acts it lacks are never chosen', async () => {
  const all = await readArt(SAGE_BIN);
  assert.ok('tap_hello' in all && 'work_tests_fail' in all && 'glyph_glitch' in all);
  assert.equal(all.tap_hello, 40 / 24);
  // (an art without some of the table's acts, made from the committed one, so the test does not hang on what it holds)
  const LACKS = ['holo_clock', 'holo_battery', 'life_tests_fail', 'done_hearts', 'glyph_form', 'holo_tests', 'holo_screen_tests', 'life_deploy', 'holo_self', 'holo_life', 'holo_screen_self'];
  const acts = Object.fromEntries(Object.entries(all).filter(([k]) => !LACKS.includes(k)));
  for (const a of LACKS) assert.ok(!(a in acts), a);
  const m = mindWith(acts, 7);
  const said = m.know(acts);
  assert.match(said.why, /not these of the table: .*holo_clock/);
  const seen = new Set();
  for (let k = 0; k < 40; k++) {
    const d = m.signal({ signal: 'tests', ok: false, now: T0 + k * 61, mood: 'working' });
    assert.ok(d.play in acts, d.play);
    seen.add(d.play);
    assert.match(d.why, /not in the art: life_tests_fail, holo_tests, holo_screen_tests/);
  }
  assert.deepEqual([...seen].sort(), ['glyph_glitch', 'work_tests_fail']);
  for (let k = 0; k < 200; k++) {
    const d = m.signal({ signal: 'idle', around: true, late: k % 2 === 0, now: T0 + 10_000 + k * 60, mood: 'idle' });
    assert.ok(d.play in acts, d.play);
  }
  assert.match(m.signal({ signal: 'conflict', now: T0 + 30_000 }).play, /^(tap_dizzy|glyph_glitch)$/);
  const art = new Mind({ site });
  art.know(['fidget_look']);
  assert.match(art.signal({ signal: 'tests', ok: false, now: T0 }).why, /holds none of work_tests_fail, life_tests_fail/);
});

test('a reaction to work preempts an idle one, and an idle one waits for it', () => {
  const m = mindWith();
  const idle = m.signal({ signal: 'idle', around: true, now: T0, mood: 'idle' });
  assert.ok(idle.play);
  const work = m.signal({ signal: 'tests', ok: false, now: T0 + 1, mood: 'idle' });
  assert.ok(work.play, 'work breaks in on idling');
  assert.match(m.signal({ signal: 'idle', around: true, now: T0 + 2, mood: 'idle' }).why, new RegExp(`busy with ${work.play}`));
  assert.match(m.signal({ signal: 'tap', now: T0 + 2.5, mood: 'idle' }).why, /busy/, 'a tap does not break in on work either');
  assert.ok(m.signal({ signal: 'idle', around: true, now: T0 + 1 + 0.5 + 3 + 0.01, mood: 'idle' }).play, 'once the act is over');
});

test('each reaction keeps its cooldown, and passing tests and a Stop share the celebration\'s ten minutes', () => {
  const m = mindWith();
  assert.ok(m.signal({ signal: 'tests', ok: false, now: T0 }).play);
  assert.match(m.signal({ signal: 'tests', ok: false, now: T0 + 30 }).why, /played 30 s ago/);
  assert.ok(m.signal({ signal: 'tests', ok: false, now: T0 + 61 }).play);
  assert.ok(m.signal({ signal: 'done', busy: false, now: T0 + 100 }).play);
  assert.match(m.signal({ signal: 'tests', ok: true, now: T0 + 400 }).why, /done: played 300 s ago/);
  assert.ok(m.signal({ signal: 'tests', ok: true, now: T0 + 701 }).play);
  assert.ok(m.signal({ signal: 'waiting', now: T0 + 1000, mood: 'alert' }).play);
  assert.ok(!m.signal({ signal: 'waiting', now: T0 + 1170, mood: 'alert' }).play);
  assert.ok(m.signal({ signal: 'waiting', now: T0 + 1181, mood: 'alert' }).play);
});

test('idle never repeats an act within the last several, and never twice in a row even alone', () => {
  const m = mindWith(undefined, 3);
  const played = [];
  for (let k = 0; k < 400; k++) played.push(m.signal({ signal: 'idle', around: true, now: T0 + k * 60, mood: 'idle' }).play);
  for (let k = 1; k < played.length; k++) {
    const lately = played.slice(Math.max(0, k - RECENT), k);
    assert.ok(!lately.includes(played[k]), `${played[k]} again within ${RECENT} at ${k}`);
  }
  const away = [];
  for (let k = 0; k < 200; k++) away.push(m.signal({ signal: 'idle', around: false, now: T0 + 30_000 + k * 60, mood: 'idle' }).play);
  assert.ok(away.every((a) => a.startsWith('fidget_')), 'only fidgets while the author is away');
  for (let k = 1; k < away.length; k++) assert.notEqual(away[k], away[k - 1]);
});

test('weights: mostly fidgets, the camera and holograms now and then, the rain\'s acts each rarer, the rarest rarest', () => {
  const m = mindWith(undefined, 11);
  const n = {};
  let t = T0;
  for (let k = 0; k < 6000; k++) {
    const a = m.signal({ signal: 'idle', around: true, now: (t += 60), mood: 'idle' }).play;
    n[a] = (n[a] || 0) + 1;
  }
  const count = (re) => Object.entries(n).filter(([a]) => re.test(a)).reduce((s, [, c]) => s + c, 0);
  assert.ok(count(/^fidget_/) / 6000 > 0.5, JSON.stringify(n));
  const fewestFidget = Math.min(...Object.keys(REACTIONS.idle.acts).filter((a) => a.startsWith('fidget_')).map((a) => n[a]));
  for (const a of Object.keys(REACTIONS.idle.acts).filter((x) => /^(cam|holo|glyph)_/.test(x))) assert.ok(n[a] < fewestFidget, `${a} ${n[a]}`);
  // the celebrations, ten minutes apart with its idling in between, as on the desk
  const done = {};
  for (let k = 0; k < 3000; k++) {
    for (let i = 0; i < 10; i++) m.signal({ signal: 'idle', around: true, now: (t += 60), mood: 'idle' });
    const a = m.signal({ signal: 'done', busy: false, now: (t += 1), mood: 'done' }).play;
    done[a] = (done[a] || 0) + 1;
  }
  assert.ok(done.holo_screen_self < done.glyph_joy && done.glyph_joy < done.done_glider && done.glyph_joy < done.done_hearts, JSON.stringify(done));
  // tests failing: the rarer acts rarer
  const fail = {};
  for (let k = 0; k < 3000; k++) {
    for (let i = 0; i < 3; i++) m.signal({ signal: 'idle', around: true, now: (t += 60), mood: 'idle' });
    const a = m.signal({ signal: 'tests', ok: false, now: (t += 1), mood: 'working' }).play;
    fail[a] = (fail[a] || 0) + 1;
  }
  for (const rare of ['holo_screen_tests', 'glyph_glitch']) for (const common of ['work_tests_fail', 'life_tests_fail', 'holo_tests']) assert.ok(fail[rare] < fail[common], JSON.stringify(fail));
});

test('late at night with the author still at it: the clock once a night, dozing now and then', () => {
  const m = mindWith(undefined, 5);
  const first = m.signal({ signal: 'idle', around: true, late: true, now: T0, mood: 'idle' });
  assert.equal(first.play, 'holo_clock');
  const played = [];
  for (let k = 1; k <= 300; k++) played.push(m.signal({ signal: 'idle', around: true, late: true, now: T0 + k * 60, mood: 'idle' }).play);
  assert.ok(!played.includes('holo_clock'), 'once a night');
  assert.ok(played.filter((a) => a === 'glyph_doze').length > 10, 'dozing now and then');
  assert.equal(m.signal({ signal: 'idle', around: true, late: true, now: T0 + 13 * 3600, mood: 'idle' }).play, 'holo_clock', 'the next night');
  const day = mindWith(undefined, 5), awake = [];
  for (let k = 0; k < 300; k++) awake.push(day.signal({ signal: 'idle', around: true, late: false, now: T0 + k * 60, mood: 'idle' }).play);
  assert.ok(!awake.includes('holo_clock') && !awake.includes('glyph_doze'));
  assert.notEqual(mindWith().signal({ signal: 'idle', around: false, late: true, now: T0, mood: 'idle' }).play, 'holo_clock', 'not for nobody');
});

test('its battery: drooping once when it falls below a quarter, not again until it has been back above', () => {
  const m = mindWith();
  const at = (battery, k) => m.signal({ signal: 'usage', battery, now: T0 + k, mood: 'idle' });
  assert.equal(at(0.2, 0).play, undefined, 'the first reading is where it starts');
  assert.equal(at(0.5, 10).play, undefined);
  assert.equal(at(0.24, 20).play, 'holo_battery');
  assert.equal(at(0.1, 30).play, undefined);
  assert.equal(at(0.02, 40).play, 'go_charge', 'near empty, it goes to charge by itself');
  assert.equal(at(0.01, 45).play, undefined, 'once');
  assert.equal(at(0.3, 50).play, undefined);
  assert.equal(at(0.2, 60).play, 'holo_battery');
  assert.equal(at(0.02, 70).play, 'go_charge', 'and again once it has been back above');
});

// its patience, the website's: taps on and on run it out; how it runs out depends on how it is bothered
const tap = (m, now, extra = {}) => m.signal({ signal: 'tap', now, mood: 'idle', ...extra });

test('a tap is a poke, as the website counts it, and patience comes back when it is left alone', () => {
  const m = mindWith({ tap_hello: 1 });
  assert.equal(tap(m, T0).play, 'tap_hello');
  assert.equal(m.patience.used, site.PATIENCE.poke);
  tap(m, T0 + 2);
  const used = m.patience.used;
  assert.ok(Math.abs(used - (site.PATIENCE.poke * 2 - site.PATIENCE.back * (2 - TOUCH))) < 1e-9, String(used));
  assert.equal(tap(m, T0 + 100).play, 'tap_hello');
  assert.equal(m.patience.used, site.PATIENCE.poke, 'all of it back after a while, and this tap\'s poke');
});

test('tapped on and on in the middle of its acts, it runs out with a glitch, and is cross a while', () => {
  const m = mindWith({ tap_hello: 40 / 24, glyph_glitch: 176 / 24, fidget_look: 4 });
  let d, t = T0, n = 0;
  // (a second apart is a beat, but this art has no dance: each is a poke, in the middle of the act before)
  do d = tap(m, (t += 1)), n++; while (d.play === 'tap_hello' && n < 30);
  assert.equal(d.play, 'glyph_glitch', JSON.stringify(d));
  assert.ok(n >= 4 && n <= 8, `ran out after ${n} taps`);
  assert.equal(m.patience.used, site.PATIENCE.after);
  d = tap(m, t + 20);
  assert.equal(d.play, undefined);
  assert.equal(d.why, site.CROSS_ANSWER);
  assert.equal(tap(m, t + 120).play, 'tap_hello', 'no longer cross, and patient again');
});

test('tapped on and on, but each time after its act, it minds it and sulks', () => {
  const m = mindWith({ tap_hello: 40 / 24, sulk: 156 / 24 });
  let d, t = T0, n = 0;
  do d = tap(m, (t += 2.4)), n++; while (d.play === 'tap_hello' && n < 60);
  assert.equal(d.play, 'sulk');
  assert.match(d.why, /minds it, and sulks/);
  assert.ok(n > 10, `ran out after ${n} taps`);
  const without = mindWith({ tap_hello: 40 / 24 });
  t = T0; n = 0;
  do d = tap(without, (t += 2.4)), n++; while (d.play === 'tap_hello' && n < 60);
  assert.equal(d.play, undefined, 'an art without the act plays nothing, and says so');
  assert.match(d.why, /sulks: the art holds none of sulk/);
});

test('bothered on its charger (its usage at the limit), it will not be disturbed', () => {
  const m = mindWith({ tap_hello: 40 / 24 });
  m.signal({ signal: 'usage', battery: 0.5, now: T0 - 1 });
  m.signal({ signal: 'usage', battery: CHARGING / 2, now: T0 });
  let d, t = T0, n = 0;
  do d = tap(m, (t += 2.4)), n++; while (d.play === 'tap_hello' && n < 60);
  assert.match(d.why, /do not disturb/);
  const off = mindWith({ tap_hello: 40 / 24 });
  let k = 0;
  for (t = T0; tap(off, (t += 2.4)).play === 'tap_hello' && k < 60; k++);
  assert.ok(n < k, `on its charger it runs out sooner (${n} taps against ${k})`);
});

test('shaken on top of being poked, it runs out of patience and is cross', () => {
  const m = mindWith();
  // (unevenly spaced, so not a beat, and none gentle)
  for (const k of [0, 1, 2.9, 3.9]) assert.equal(tap(m, T0 + k).play, 'tap_hello');
  const d = m.signal({ signal: 'shake', now: T0 + 4.5, mood: 'idle' });
  assert.equal(d.play, 'sulk', JSON.stringify(d));
  assert.equal(m.signal({ signal: 'shake', now: T0 + 10, mood: 'idle' }).play, 'sulk', 'shaken again while cross, it sulks');
  assert.equal(m.signal({ signal: 'shake', now: T0 + 12, mood: 'idle' }).play, undefined, 'and not again at once');
  assert.equal(mindWith().signal({ signal: 'shake', now: T0, mood: 'idle' }).play, 'glyph_dissolve', 'one shake alone loosens it into glyphs');
  assert.equal(mindWith().signal({ signal: 'shake', seconds: 3, now: T0, mood: 'idle' }).play, 'glyph_dissolve');
  assert.equal(mindWith().signal({ signal: 'shake', seconds: 1.5, now: T0, mood: 'idle' }).play, 'tap_dizzy', 'shaken a little, dizzy');
});

test('shaken again and again within a short time, it stops loosening into glyphs and gets cross', () => {
  const m = mindWith(), played = [];
  for (let k = 0; k < 8; k++) played.push(m.signal({ signal: 'shake', now: T0 + k * 6, mood: 'idle' }).play);
  assert.equal(played[0], 'glyph_dissolve');
  const out = played.findIndex((a) => a === 'sulk');
  assert.ok(out >= 2 && out <= 4, `it runs out of patience on the third to fifth: ${played}`);
  assert.ok(played.slice(out + 1).every((a) => a !== 'glyph_dissolve'), `no glyphs once cross: ${played}`);
});

// how it takes a touch on the desk: the moment, the rhythm of your taps, and your history with it
test('asleep, the first tap stirs it, the next wakes it, and woken again and again it sulks', () => {
  const m = mindWith();
  const night = (k) => tap(m, T0 + k, { mood: 'night' });
  assert.equal(night(0).play, 'sleep_stir');
  assert.equal(night(5).play, 'cam_wake');
  assert.equal(night(12).play, 'sulk');
  assert.equal(night(20).why, site.CROSS_ANSWER, 'and cross a while');
});

test('a knock: two quick taps after a quiet, and it looks out to see who is there', () => {
  const m = mindWith();
  assert.equal(tap(m, T0).play, 'tap_hello');
  assert.equal(tap(m, T0 + 0.8).play, 'tap_knock');
});

test('taps in a beat make it dance, once; more of the same is poking again', () => {
  const m = mindWith();
  const plays = [0, 1, 2].map((k) => tap(m, T0 + 10 + k).play), used = m.patience.used;
  plays.push(tap(m, T0 + 13).play);
  assert.equal(plays[3], 'rhythm_dance');
  assert.ok(m.patience.used <= used, 'play is not a bother');
  const more = [4, 5, 6, 7].map((k) => tap(m, T0 + 10 + k).play);
  assert.ok(!more.includes('rhythm_dance'), 'it does not dance again so soon: ' + more);
});

test('while it needs you a tap is "seen", and it nods; while it reads, it looks up at you', () => {
  assert.equal(tap(mindWith(), T0, { mood: 'alert' }).play, 'nod');
  assert.match(tap(mindWith(), T0, { mood: 'working' }).play, /^fidget_(look|glance)$/);
});

test('the first tap of a new day is a greeting', () => {
  const m = mindWith();
  tap(m, T0);
  assert.match(tap(m, T0 + 24 * 3600).play, /^(hello|glyph_eyes|glyph_form)$/);
});

test('after it sulked and the crossness passed, a gentle tap makes up, with hearts', () => {
  const m = mindWith({ tap_hello: 40 / 24, sulk: 156 / 24, done_hearts: 3 });
  let d, t = T0, n = 0;
  do d = tap(m, (t += 2.4)), n++; while (d.play !== 'sulk' && n < 60);
  assert.equal(d.play, 'sulk');
  assert.equal(tap(m, t + 10).why, site.CROSS_ANSWER);
  assert.equal(tap(m, t + 60).play, 'done_hearts', 'made up');
  assert.equal(m.grudge, false);
});

test('fond of you after many gentle taps, it sometimes answers with hearts', () => {
  const m = mindWith(undefined, 3);
  const plays = [];
  for (let k = 0; k < 60; k++) plays.push(tap(m, T0 + k * 30).play);
  assert.ok(m.fondness(T0 + 60 * 30) > 0.6, 'fond of you: ' + m.fondness(T0 + 60 * 30));
  assert.ok(plays.slice(30).includes('done_hearts'), 'hearts now and then');
  assert.ok(m.fondness(T0 + 60 * 30 + 24 * 3600) < 0.2, 'and it fades over a day apart');
});

test('a failed tool call startles it, and a commit gets a nod', () => {
  const m = mindWith();
  assert.equal(m.signal({ signal: 'oops', now: T0, mood: 'working' }).play, 'work_oops');
  assert.equal(m.signal({ signal: 'commit', now: T0 + 100, mood: 'working' }).play, 'nod');
});


test('a long working stretch is never one pose: busy (from a bridge older than the work signal) plays something different each time, and nods off alone', () => {
  const m = mindWith(), played = [];
  for (let k = 0; k < 60; k++) played.push(m.signal({ signal: 'busy', around: true, now: T0 + k * 90, mood: 'working' }).play);
  assert.ok(played.every(Boolean), 'something every time');
  for (let k = 1; k < played.length; k++) assert.notEqual(played[k], played[k - 1], 'never the same twice running');
  assert.ok(new Set(played).size >= 6, `a range of things: ${[...new Set(played)]}`);
  const alone = [];
  for (let k = 0; k < 30; k++) alone.push(mindWith().signal({ signal: 'busy', around: false, now: T0 + k, mood: 'working' }).play);
  assert.ok(alone.includes('glyph_doze') && alone.every((a) => a in REACTIONS.busy_away.acts));
});

test('spun on the desk it is dizzy, and spun again and again it is cross', () => {
  assert.equal(mindWith().signal({ signal: 'spun', turns: 1.2, now: T0, mood: 'idle' }).play, 'tap_dizzy');
  const m = mindWith(), played = [];
  for (let k = 0; k < 6; k++) played.push(m.signal({ signal: 'spun', turns: 2, now: T0 + k * 6, mood: 'idle' }).play);
  assert.ok(played.includes('sulk'), `cross in the end: ${played}`);
});

test('moved in its sleep, it wakes, crosser the harder; awake, only a hard move gets a look', () => {
  const asleep = (g) => mindWith().signal({ signal: 'moved', strength: g, now: T0, mood: 'night' });
  assert.equal(asleep(0.15).play, 'cam_wake');
  assert.equal(asleep(0.45).play, 'tap_dizzy');
  const shoved = mindWith(), d = shoved.signal({ signal: 'moved', strength: 1.2, now: T0, mood: 'night' });
  assert.equal(d.play, 'sulk');
  assert.ok(shoved.crossUntil > T0, 'shoved awake, it is cross a while');
  assert.equal(mindWith().signal({ signal: 'moved', strength: 0.2, now: T0, mood: 'idle' }).play, undefined, 'awake, its body answers');
  assert.ok(['fidget_look', 'fidget_glance'].includes(mindWith().signal({ signal: 'moved', strength: 0.8, now: T0, mood: 'idle' }).play));
});

// ── the kind of work (sheet 28): the work signal, about once a second while a session works ──
/** a mind whose art holds every act of the table, each six seconds long */
const working = (seed = 1) => mindWith(Object.fromEntries(TABLE.map((a) => [a, 6])), seed);
const work = (m, now, kind, more = {}) => m.signal({ signal: 'work', kind, now, mood: 'working', agents: 0, ...more });

test('working, an act for the kind of the moment, then nothing until the act is over and a breath has passed', () => {
  const m = working();
  const first = work(m, T0, 'read');
  assert.ok(first.play in REACTIONS.work_read.acts, first.play);
  assert.match(work(m, T0 + 1, 'read').why, new RegExp(`busy with ${first.play}`));
  const over = T0 + 0.5 + 6;                                      // (it walks there, then plays six seconds)
  assert.match(work(m, over + BREATH / 2, 'search').why, /breath/);
  const next = work(m, over + BREATH + 0.01, 'search');
  assert.ok(next.play in REACTIONS.work_search.acts, `${next.play}: the kind of the moment then`);
  for (const [kind, reaction] of [['write', 'work_write'], ['run', 'work_run'], ['think', 'work_think']]) {
    const d = work(working(), T0, kind);
    assert.ok(d.play in REACTIONS[reaction].acts, `${kind}: ${d.play}`);
  }
});

test('working, none of a kind\'s acts again within 40 s, and with all of them resting the working loop goes on', () => {
  const m = working(), played = [];
  for (let k = 0; k < 180; k++) { const d = work(m, T0 + k, 'read'); if (d.play) played.push([T0 + k, d.play]); }
  for (const [t, a] of played) for (const [u, b] of played) if (u > t && a === b) assert.ok(u - t >= 40, `${a} again after ${u - t} s`);
  // (its three acts take 25.5 s with their breaths, then they rest: about 15 in three minutes, the book between rounds)
  assert.ok(played.length >= 12 && played.length <= 15, `${played.length} acts in three minutes: ${played.map(([, a]) => a)}`);
  const resting = [...Array(40).keys()].map((k) => work(m, T0 + 180 + k, 'read').why).filter((why) => /every act resting/.test(why));
  assert.ok(resting.length > 0, 'a stretch with all of them resting: the book');
  // (an act played by another reaction rests too)
  const n = working();
  assert.equal(n.signal({ signal: 'waiting', now: T0, mood: 'alert' }).play !== undefined, true);
  const looked = n.recent[n.recent.length - 1];
  for (let k = 0; k < 30; k++) { const d = work(n, T0 + 20 + k, 'search'); assert.notEqual(d.play, looked, 'resting after looking at you'); }
});

test('agents sent out wait for the next free moment and go first, one copy each up to three; one back is shown too', () => {
  const m = working();
  const reading = work(m, T0, 'read');
  assert.ok(reading.play);
  assert.match(work(m, T0 + 1, 'delegate').why, /busy/);
  work(m, T0 + 1.2, 'delegate');
  const free = T0 + 0.5 + 6 + BREATH + 0.01;
  assert.equal(work(m, free, 'read').play, 'holo_delegate_two', 'two agents went: two copies, before the kind of the moment');
  const after = free + 0.5 + 6 + BREATH + 0.01;
  assert.ok(work(m, after, 'read').play in REACTIONS.work_read.acts, 'shown once');
  const n = working();
  assert.equal(work(n, T0, 'delegate').play, 'holo_delegate', 'free: at once, one copy');
  for (let k = 0; k < 5; k++) work(n, T0 + 1 + k * 0.1, 'delegate');
  assert.equal(work(n, T0 + 0.5 + 7 + BREATH + 0.01, 'read').play, 'holo_delegate_three', 'five more meanwhile: three copies');
  const back = working();
  assert.equal(work(back, T0, 'returned', { agents: 0 }).play, 'holo_return');
  const late = working();
  work(late, T0 - 61, 'delegate', { mood: 'idle' });
  assert.ok(work(late, T0, 'read').play in REACTIONS.work_read.acts, 'one sent out over a minute ago is let go');
});

test('the work signal plays only while working, below every reaction to work, and in no quiet mood', () => {
  for (const mood of ['idle', 'alert', 'night', 'meeting', 'done']) assert.equal(working().signal({ signal: 'work', kind: 'read', now: T0, mood }).play, undefined, mood);
  const m = working();
  assert.ok(work(m, T0, 'read').play);
  assert.ok(m.signal({ signal: 'tests', ok: false, now: T0 + 1, mood: 'working' }).play, 'tests failing play at once, after the act on screen');
  assert.match(work(m, T0 + 2, 'read').why, /busy with/);
  const lacking = new Mind({ site, random: seeded(3) });
  lacking.know(['cam_peek']);
  assert.equal(work(lacking, T0, 'read').play, 'cam_peek', 'an art without the new acts still shows reading with the old');
  assert.match(work(lacking, T0 + 60, 'write').why, /holds none of holo_write, glyph_decode/);
});

// ── from the editor (tools/vscode) ──
test('from the editor: a save only while idle and rarely, a debug session starting, the errors going up or to none', () => {
  const m = mindWith();
  assert.ok(m.signal({ signal: 'save', now: T0, mood: 'idle' }).play in REACTIONS.save.acts);
  assert.equal(m.signal({ signal: 'save', now: T0 + 60, mood: 'idle' }).play, undefined, 'saving every few seconds does not twitch it');
  assert.ok(m.signal({ signal: 'save', now: T0 + 241, mood: 'idle' }).play in REACTIONS.save.acts);
  assert.equal(mindWith().signal({ signal: 'save', now: T0, mood: 'working' }).play, undefined, 'while Claude works, the work signal shows it');
  assert.ok(mindWith().signal({ signal: 'debug', phase: 'start', now: T0, mood: 'idle' }).play in REACTIONS.debug.acts);
  assert.equal(mindWith().signal({ signal: 'debug', phase: 'end', now: T0, mood: 'idle' }).play, undefined);
  assert.equal(mindWith().signal({ signal: 'problems', change: 'up', count: 3, now: T0, mood: 'idle' }).play, 'fidget_glance');
  assert.equal(mindWith().signal({ signal: 'problems', change: 'up', count: 3, now: T0, mood: 'working' }).play, undefined, 'they come and go as Claude edits');
  assert.equal(mindWith().signal({ signal: 'problems', change: 'down', count: 1, now: T0, mood: 'idle' }).play, undefined);
  assert.ok(mindWith().signal({ signal: 'problems', change: 'clear', count: 0, now: T0, mood: 'working' }).play in REACTIONS.problems_clear.acts);
  for (const mood of ['night', 'meeting', 'alert']) assert.equal(mindWith().signal({ signal: 'problems', change: 'clear', count: 0, now: T0, mood }).play, undefined, mood);
  // the editor's tests, builds, commits, pushes and failures are the signals Claude Code's hooks send
  assert.ok(mindWith().signal({ signal: 'tests', ok: false, now: T0, mood: 'idle' }).play in REACTIONS.tests_fail.acts);
});
