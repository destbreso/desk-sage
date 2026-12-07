// Does the emulator's body move as the board's does? Every gesture of the demo (emulator/gestures.mjs), with rest
// before and after it, is read as the board's sensor reads it, a sample a millisecond, and fed both to the firmware's
// own motion.h built for the Mac (tools/motion_check.cpp) and to the emulator's emulator/motion.mjs. What each reports
// (a shake, a move, a spin, a twist, every turn it followed, every jolt) must be the same, at the same millisecond, whether a
// knock would find it standing still and whether a jolt just began on it the same at every sample, and its body (up,
// lean, slide, pitch, turn) within TOLERANCE of the board's all the way through.
//
//   node emulator/checks/motion_fidelity.mjs

import { execFileSync } from 'node:child_process';
import { statSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Motion } from '../motion.mjs';
import { GESTURES, Hand } from '../gestures.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOLERANCE = { up: 1e-4, lean: 0.05, slide: 0.05, pitch: 0.05, turn: 0.05 };   // degrees and pixels

export function buildMotionCheck() {
  const src = join(ROOT, 'tools', 'motion_check.cpp'), dir = join(ROOT, 'firmware', 'src');
  const exe = join(tmpdir(), 'desk_sage_motion_check');
  const deps = [src, join(dir, 'motion.h')];
  if (!existsSync(exe) || statSync(exe).mtimeMs < Math.max(...deps.map(f => statSync(f).mtimeMs)))
    execFileSync('clang++', ['-O2', '-std=c++17', '-I', dir, src, '-o', exe]);
  return exe;
}

// rest, then each gesture with rest after it: "<ms> <dt> <x> <y> <z> <gx> <gy> <gz>"
export function stream() {
  const hand = new Hand(), lines = [];
  let ms = 1;
  const run = n => { for (let i = 0; i < n; i++, ms++) lines.push(`${ms} 0.001 ${hand.reading(ms).join(' ')}`); };
  run(2000);
  for (const name of Object.keys(GESTURES)) { hand.start(name, ms); run(Math.round(GESTURES[name].seconds * 1000) + 3500); }
  return lines;
}

// everything reported this sample, as tools/motion_check.cpp prints it
const said = m => [m.shakePending && `shake:${m.shakeSecs.toFixed(1)}`, m.spunPending && `spun:${m.spunTurns.toFixed(1)}`, m.movedPending && `moved:${m.movedPeak.toFixed(2)}`,
  m.twistPending && `twist:${m.twistDeg.toFixed(0)}`,
  m.turnPending && `turn:${[m.turnOut, m.turnNet, m.turnAll].map(v => v.toFixed(0)).join(',')},${m.turnMs},${m.turnPeak.toFixed(0)},${m.turnMoved.toFixed(2)},${+m.turnShook}${+m.turnSpun}${+m.turnTwist}`,
  m.joltPending && `jolt:${m.joltPeak.toFixed(2)},${m.joltMs},${m.joltTilt.toFixed(0)},${m.joltTurn.toFixed(0)},${m.joltRest},${m.joltRing},${m.joltAs}`,
  m.knockPending && `knock:${m.knockAt}`]
  .filter(Boolean).join('|') || '-';

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const lines = stream();
  const board = execFileSync(buildMotionCheck(), { input: lines.join('\n') + '\n', maxBuffer: 1 << 28 }).toString().trim().split('\n');
  const m = new Motion(), worst = { up: 0, lean: 0, slide: 0, pitch: 0, turn: 0 }, boardSaid = [], emuSaid = [];
  let stillDiffers = 0;
  for (let i = 0; i < lines.length; i++) {
    const [ms, dt, x, y, z, gx, gy, gz] = lines[i].split(' ').map(Number);
    m.step(x, y, z, gx, gy, gz, dt, ms);
    const e = said(m); m.shakePending = m.spunPending = m.movedPending = m.twistPending = m.turnPending = m.joltPending = m.knockPending = false;
    const b = board[i].split(' '), bv = b.slice(1, 12).map(Number);
    if (e !== '-') emuSaid.push(`${ms} ${e}`);
    if (b[14] !== '-') boardSaid.push(`${b[0]} ${b[14]}`);
    if (+b[12] !== +m.still || +b[13] !== +m.struck) stillDiffers++;
    worst.up = Math.max(worst.up, Math.abs(m.upX - bv[0]), Math.abs(m.upY - bv[1]), Math.abs(m.upZ - bv[2]));
    worst.lean = Math.max(worst.lean, Math.abs(m.lean - bv[3]));
    worst.slide = Math.max(worst.slide, Math.abs(m.slide - bv[5]));
    worst.pitch = Math.max(worst.pitch, Math.abs(m.pitch - bv[6]));
    worst.turn = Math.max(worst.turn, Math.abs(m.turn - bv[8]));
  }
  const sameSaid = boardSaid.join('|') === emuSaid.join('|') && !stillDiffers;
  const within = Object.keys(TOLERANCE).every(k => worst[k] <= TOLERANCE[k]);
  console.log(JSON.stringify({ samples: lines.length, gestures: Object.keys(GESTURES), board: boardSaid, emulator: sameSaid ? 'the same' : emuSaid, stillDiffers, worst, tolerance: TOLERANCE, ok: sameSaid && within }, null, 1));
  process.exit(sameSaid && within ? 0 : 1);
}
