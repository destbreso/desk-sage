// The board, as firmware/src/main.cpp runs it: the .bin parser, the player and its state graph, the
// things it does on its own, its antenna and the corner marks, the backlight, taps, the clock, the serial commands and
// clips.
// Each method names the function it mirrors in main.cpp; keep them in step. What the hardware does
// (the clock, the display, the backlight pin, the accelerometer, the serial line) comes in through
// the hooks the constructor takes, so a page and a test drive the same code. Inflating a compressed frame is one of
// them (`inflate`: inflate-node.mjs under Node, prepared() from packed.mjs in the page); without it such a frame is
// refused, as one that does not inflate.

import { Canvas, W, H } from './vec.mjs';
import * as glyphs from './glyphs.mjs';
import * as packed from './packed.mjs';
import * as antenna from './antenna.mjs';
import { Sprite, color565 } from './lgfx.mjs';
import { Motion, REST_Y, REST_Z, POISE_DEG, POISE_DPS, POISE_PX, POISE_TURN, POISE_TURN_DPS } from './motion.mjs';
import * as clockface from './clock.mjs';
import * as ask from './ask.mjs';

export const LOOP = 0, TRANS = 1, EVENT = 2;
export const MAX_MOODS = 12, MAX_SRC = 33, MAX_SEQ = 750 + MAX_SRC - 1;     // source 0 is the flash art, the rest are clips
export const ESCALATE_MS = 45000, LONGHAUL_MS = 10 * 60 * 1000;
export const WOKEN_MS = 5 * 60 * 1000;          // offline, woken by a touch: awake this long, night or not
export const BL_DAY = 255, BL_NIGHT = 70;
export const HOST_TIMEOUT_MS = 60000, OFFLINE_MARK_AFTER_MS = 8000;
export const NIGHT_FROM = 0, NIGHT_UNTIL = 8;
export const TAP_GAP_MS = 600;                                  // imuTask: a jolt this soon after a tap is the same tap
export const KNOCK_MIN_MS = 100, KNOCK_GAP_MS = 700;           // knocks in a run: each this long after the last
export const CLIP_MAX_BYTES = 2 * 1024 * 1024;
// The balance poses (sheets 20, 21 and 23): 3 * BALANCE_STEPS frames a side to side lean of (k - 6) * BALANCE_DEG, then as
// many forward and back, then as many turned by (k - 6) * TURN_DEG, if the art has them
export const BALANCE_STEPS = 13, BALANCE_DEG = 5, TURN_DEG = 10;
// the clock (sheet 25): its states, from the turn that starts it until Sage has formed again
export const CLOCK_OFF = 0, CLOCK_LEAVING = 1, CLOCK_FORMING = 2, CLOCK_SHOWING = 3, CLOCK_UNFORMING = 4, CLOCK_RETURNING = 5;
export const CLOCK_STATES = ['off', 'leaving', 'forming', 'showing', 'unforming', 'returning'];
export const CLOCK_FORM_TICKS = 64, CLOCK_UNFORM_TICKS = 64, CLOCK_RAIN = 0.25;
export const IDLE_FIDGETS = 2;                                  // played before the clock comes on by itself
// the question of a new program (POST /update/ask): how long it waits for three taps, and how long the yes then lasts
export const ASK_NONE = 0, ASK_WAITING = 1, ASK_YES = 2, ASK_NO = 3, ASK_STATES = ['none', 'waiting', 'yes', 'no'];
export const ASK_MS = 30000, ARMED_MS = 60000;
// at rest on the desk, as the sensor reads it (int16 steps of 1/8192 g): up only
export const AT_REST = [0, Math.round(REST_Y * 8192) / 8192, Math.round(REST_Z * 8192) / 8192, 0, 0, 0];

const rd16 = (b, p) => b[p] | (b[p + 1] << 8);
const rd32 = (b, p) => (b[p] | (b[p + 1] << 8) | (b[p + 2] << 16) | (b[p + 3] << 24)) >>> 0;
const toInt = s => { const v = parseInt(s, 10); return Number.isNaN(v) ? 0 : v; };       // Arduino String::toInt
const toFloat = s => { const v = parseFloat(s); return Number.isNaN(v) ? 0 : v; };
const lround = v => Math.sign(v) * Math.round(Math.abs(v));                            // lroundf: halves away from zero
const decoder = new TextDecoder('latin1');

function newSrc() { return { buf: null, offsets: 0, data: 0, end: 0, atlas: glyphs.emptyAtlas(), own: null, name: '', used: 0, tap: false }; }

function newAnim() {
  return {
    nFrames: 0, nSeqs: 0, fps: 24, nMoods: 0,
    base: new Array(MAX_MOODS).fill(0), moodName: new Array(MAX_MOODS).fill(''),
    kind: new Array(MAX_SEQ).fill(0), from: new Array(MAX_SEQ).fill(0), to: new Array(MAX_SEQ).fill(0), src: new Array(MAX_SEQ).fill(0),
    len: new Array(MAX_SEQ).fill(0), seqBuf: new Array(MAX_SEQ).fill(null), seq: new Array(MAX_SEQ).fill(0), name: new Array(MAX_SEQ).fill(''),
    loopOf: new Array(MAX_MOODS).fill(-1), transOf: Array.from({ length: MAX_MOODS }, () => new Array(MAX_MOODS).fill(-1)),
    srcs: Array.from({ length: MAX_SRC }, newSrc),
    anchors: false,                                            // its frames mark the antenna's ball (version 8's flags, bit 0)
    ok: false,
  };
}

export class Board {
  constructor({ millis, micros, random, say, push, backlight, inflate } = {}) {
    const t0 = globalThis.performance ? performance.now() : Date.now();
    this.millis = millis || (() => Math.floor(performance.now() - t0));          // since boot, as millis() is
    this.micros = micros || (() => (performance.now() - t0) * 1000);
    this.random = random || (n => Math.floor(Math.random() * n));                // Arduino's random(n): 0 .. n-1
    this.out = say || (() => {});                                                // a line to the serial port
    this.present = push || (() => {});                                           // fb.pushSprite
    this.analogWrite = backlight || (() => {});                                  // the backlight pin
    this.cv = new Canvas(); this.fb = this.cv.fb; this.gfx = new Sprite(this.fb);
    this.cv.recolour = c => this.recolour8(c);
    this.win = new packed.Window(inflate || (() => null));       // the window compressed frames are inflated into
    this.A = newAnim();
    this.problems = [];                                        // what the board would do wrong with this art (shown, not emulated)
    // player
    this.target = 0; this.curMood = 0; this.curSeq = 0; this.pendingEvent = -1;
    this.moodAfter = -1;                                       // a mood asked for while an act waits that has none drawn for it: it follows the act
    this.pendingThen = -1; this.follow = -1;                   // an act that goes on at once from the pending one, and from the one playing
    this.seqStart = 0; this.loopSince = 0; this.loopMood = -1; this.wokenAt = 0; this.nextFidget = 0; this.lastFrame = -1; this.fps = 0;
    this.lastTapAct = ''; this.lastFidgetAct = '';
    this.demo = false; this.demoStep = -1; this.demoMood = -1; this.demoAct = -1; this.demoNext = 0;
    // body colour: Tangerine, fading toward its goal
    this.tintR = 255; this.tintG = 122; this.tintB = 69; this.goalR = 255; this.goalG = 122; this.goalB = 69;
    // backlight
    this.blLast = 0; this.blLevel = BL_DAY;
    // motion sensor
    this.tapPending = false; this.tapThreshold = 0.35; this.peakJolt = 0; this.peakAt = 0; this.tapCount = 0; this.lastTap = 0;
    // imuTask's motion (motion.h), fed a sample every millisecond from `feel` (the page's hand; at rest without it)
    this.mo = new Motion(); this.imuAt = -1; this.feel = null;
    this.shakePending = false; this.shakeSecs = 0; this.movedPending = false; this.movedPeak = 0; this.spunPending = false; this.spunTurns = 0;
    this.twistPending = false; this.twistDeg = 0;
    this.doublePending = false; this.triplePending = false; this.lastKnock = 0; this.knocks = 0;   // the run of knocks
    this.runGiven = false; this.tripleGiven = false;          // a knock of the run came from "X": its triple never says yes
    this.askNow = ASK_NONE; this.askAt = 0; this.askWhy = '';  // the question of a new program
    this.avg = 1; this.lastInstant = 0; this.joltPending = false; this.joltReport = null;   // imuTask's jolt, and the jolts classified
    this.turnPending = false; this.turnReport = null; this.turnLog = false;   // every turn followed, said under "M 1"
    // the clock; its look is the board's Preferences there, and lasts here until the page is loaded again
    this.clockState = CLOCK_OFF; this.clockWant = false; this.clockByHand = true; this.clockLook = 2; this.clockSeq = -1;
    this.clockIdleMin = 3; this.idleSince = 0; this.idleFidgets = 0;     // the idle clock: its wait, since when, the fidgets in it
    this.helloOwed = false; this.actOwed = '';                 // owed to Sage when it is back from the clock
    this.clockRainAt = 0; this.clockRain0 = 0; this.clockPhase = 0;
    this.face = clockface.newFace(); this.clockOut = new Uint8Array(clockface.FRAME_BYTES); this.clockShown = null;
    // the time changing (sheet 27): the change under way, the time last shown and the one it comes from
    this.moving = clockface.newChange(); this.timeShown = [-2, -2, -2, -2]; this.changeFrom = null; this.shownLook = -1; this.lastWay = -1; this.changeAt = 0;
    this.balanceSeq = -1; this.balanceBoth = false; this.balanceTurn = false; this.balancing = false; this.settledAt = 0; this.drawnShift = 0;
    // the bridge
    this.lastHost = 0; this.clockAt = 0; this.clockBase = -1; this.hostSeen = false; this.offline = true;
    this.offlineSince = 0; this.relinkAt = 0; this.relinking = false;      // when it went offline; when its ball lit again
    this.ovWorking = 0; this.ovWaiting = 0; this.ovUnseen = 0;
    // the loop's statics
    this.slowestDraw = 0; this.drawMs = 0; this.lastFade = 0; this.lastOverlayTick = 0; this.lastAntenna = -1; this.fpsT0 = null; this.fpsN = 0;
    this.antennaBuf = new Uint8Array(antenna.MAX); this.drawnOnAntenna = null;
    this.rx = ''; this.lineBuf = '';
    this.noArt = false; this.noArtShown = 0;
  }

  say(line) { this.out(line); }                                // say(): USB (and the Wi-Fi client, which the emulator has not)

  // ---------- setup(): the art parsed, the boot mood started, and out of the rain if the art has it ----------
  setup(art) {
    this.analogWrite(BL_DAY);
    this.A.ok = !!art && this.parseArt(art, art.length, 0);
    if (!this.A.ok) {
      this.noArt = true;
      this.say('err art missing or bad (send it: tools/ota.py --art)');
      return false;
    }
    this.say(`sage ready: ${this.A.nMoods} moods, ${this.A.nSeqs} sequences, ${this.A.nFrames} frames`);
    clockface.learn(this.face, this.A.srcs[0].atlas);
    this.say(`clock: ${this.face.found} of the rain's ${clockface.RAIN} glyphs in the art`);
    this.say('imu ready');
    this.curMood = this.target = 0; this.startSeq(this.A.loopOf[0]); this.loopSince = this.millis();
    this.playEvent('glyph_form');
    this.say('wifi not set up');
    return true;
  }

  // ---------- parseArt(): the flash art (si 0), or a clip into source si, every read bounds-checked ----------
  parseArt(buf, size, si) {
    const A = this.A;
    if (!buf || size < 16) return false;
    let p = 0;
    const end = size, room = n => end - p >= n, clip = si > 0;
    const rdStr = () => { const n = buf[p++]; const s = decoder.decode(buf.subarray(p, p + n)); p += n; return s; };
    const magic = decoder.decode(buf.subarray(0, 4));
    if (magic !== 'SAGE' && magic !== 'LUMP') return false;     // LUMP: what the bake wrote before
    p += 4;
    const version = rd16(buf, p); p += 2;            // 3: every frame is pixels. 4: a frame may be instructions. 5: up to 65535 sequences. 6: glyph frames and their atlas. 7: compressed frames. 8: flags
    if (version < 3 || version > 8) return false;
    const nFrames = rd16(buf, p); p += 2;
    const nMoods = buf[p++], fps = buf[p++], moodOf = [];
    const flags = version >= 8 ? buf[p++] : 0;
    if (nMoods > MAX_MOODS) return false;
    for (let m = 0; m < nMoods; m++) {
      if (!room(2) || !room(2 + buf[p + 1])) return false;
      const base = buf[p++], name = rdStr();
      if (clip) { const k = this.moodIndex(name); if (k < 0) return false; moodOf[m] = k; continue; }
      A.base[m] = base; A.moodName[m] = name; A.loopOf[m] = -1; moodOf[m] = m;
      if (base >= nMoods) return false;
    }
    if (!clip) { A.nMoods = nMoods; A.fps = fps; A.nFrames = nFrames; A.nSeqs = 0; A.anchors = (flags & 1) === 1; for (const row of A.transOf) row.fill(-1); }
    const wide = version >= 5 ? 2 : 1;               // bytes in the sequence count
    if (!room(wide)) return false;
    const n = wide === 2 ? rd16(buf, p) : buf[p], first = A.nSeqs;
    p += wide;
    if (first + n > MAX_SEQ) return false;
    for (let i = first; i < first + n; i++) {
      if (!room(4) || !room(4 + buf[p + 3] + 2)) return false;
      if (buf[p + 1] >= nMoods || buf[p + 2] >= nMoods || (clip && buf[p] !== EVENT)) return false;
      A.kind[i] = buf[p]; A.from[i] = moodOf[buf[p + 1]]; A.to[i] = moodOf[buf[p + 2]]; A.src[i] = si; p += 3;
      A.name[i] = rdStr();
      A.len[i] = rd16(buf, p); p += 2;
      if (!A.len[i] || !room(A.len[i] * 2)) return false;
      A.seqBuf[i] = buf; A.seq[i] = p; p += A.len[i] * 2;
      for (let k = 0; k < A.len[i]; k++) if (rd16(buf, A.seq[i] + 2 * k) >= nFrames) return false;
      if (A.kind[i] === LOOP) A.loopOf[A.from[i]] = i;
      else if (A.kind[i] === TRANS) A.transOf[A.from[i]][A.to[i]] = i;
    }
    if (!clip) for (let m = 0; m < nMoods; m++) if (A.loopOf[m] < 0) return false;
    if (!clip) {                                               // its balance poses, if the art has them, all of them (sheet 20)
      this.balanceSeq = -1;
      for (let i = first; i < first + n; i++)
        if (A.name[i] === 'balance' && A.len[i] % (3 * BALANCE_STEPS) === 0 && A.len[i] <= 9 * BALANCE_STEPS) {
          this.balanceSeq = i; this.balanceBoth = A.len[i] >= 6 * BALANCE_STEPS; this.balanceTurn = A.len[i] === 9 * BALANCE_STEPS;
        }
    }
    const atlas = glyphs.emptyAtlas();
    if (version >= 6 && (p = glyphs.parseAtlas(buf, p, end, atlas)) < 0) return false;
    if (!room(nFrames * 4)) return false;
    const S = A.srcs[si];
    S.buf = buf; S.offsets = p; p += nFrames * 4; S.data = p; S.end = end; S.atlas = atlas;
    const have = end - S.data;
    for (let f = 0; f < nFrames; f++) {      // the top two bits: 00 pixels, 01 compressed (version 7), 10 instructions, 11 glyphs (version 6)
      const o = rd32(buf, S.offsets + 4 * f), kind = o >>> 30, at = o & 0x3FFFFFFF;
      if ((kind === 1 && version < 7) || (kind === 3 && version < 6)) return false;
      if (kind === 1) { if (!packed.check(buf, S.offsets, S.data, have, nFrames, at)) return false; continue; }
      if (at >= have || (kind >= 2 && (at + 2 > have || at + 2 + rd16(buf, S.data + at) > have))) return false;
      if (kind === 3 && rd16(buf, S.data + at) < 2) return false;
    }
    A.nSeqs = first + n;
    return true;
  }
  moodIndex(n) { for (let m = 0; m < this.A.nMoods; m++) if (this.A.moodName[m] === n) return m; return -1; }
  eventIndex(n) { for (let i = this.A.nSeqs - 1; i >= 0; i--) if (this.A.kind[i] === EVENT && this.A.name[i] === n) return i; return -1; }   // newest first

  // ---------- body colour: recolor() for pixels, recolour8() for an instruction's colour ----------
  recolor(v) {                                       // v: RGB565
    const r = (v >> 11) << 3, g = ((v >> 5) & 63) << 2, b = (v & 31) << 3;
    if (r < 8 && g < 8 && b < 8) return v;                     // black stays black
    const beta = g / 241, alpha = r / 255 - beta;
    if (alpha <= 0.02) return v;                               // pure line colour: unchanged
    if (b < alpha * 255 + beta * 220 - 48) return v;           // a real colour: keep it
    return color565(Math.min(255, Math.trunc(alpha * this.tintR + beta * 255)), Math.min(255, Math.trunc(alpha * this.tintG + beta * 241)), Math.min(255, Math.trunc(alpha * this.tintB + beta * 220)));
  }
  recolour8(c) {
    const r = c[0], g = c[1], b = c[2];
    if (r < 8 && g < 8 && b < 8) return;
    const beta = g / 241, alpha = r / 255 - beta;
    if (alpha <= 0.02 || b < alpha * 255 + beta * 220 - 48) return;
    c[0] = Math.min(255, Math.trunc(alpha * this.tintR + beta * 255)); c[1] = Math.min(255, Math.trunc(alpha * this.tintG + beta * 241)); c[2] = Math.min(255, Math.trunc(alpha * this.tintB + beta * 220));
  }

  // ---------- drawFrame(): instructions through vec, glyphs through glyphs, or RLE runs of [count][rgb565 big-endian];
  // a compressed frame inflated into the window first, and one that does not inflate not drawn, and said once;
  // afterwards cv.anchored says whether the frame marked its antenna's ball, and where ----------
  drawFrame(src, idx) {
    const S = this.A.srcs[src];
    this.cv.anchored = false;
    let buf = S.buf;
    const o = rd32(buf, S.offsets + 4 * idx);
    let kind = o >>> 30, p = S.data + (o & 0x3FFFFFFF), end = S.end;
    if (kind === 1) {
      const h = packed.head(buf, p), base = h.base === packed.NONE ? -1 : S.data + (rd32(buf, S.offsets + 4 * h.base) & 0x3FFFFFFF);
      const w = this.win, known = w.bad !== null && w.bad[0] === buf && w.bad[1] === p;
      const q = w.open(buf, p, base);
      if (q < 0) { if (!known) this.say(`frame ${idx} does not inflate`); return; }
      kind = h.kind; buf = w.buf; p = q; end = q + h.size;
    }
    if (kind === 3) { glyphs.draw(this.fb, S.atlas, buf, p + 2, rd16(buf, p)); return; }     // glyphs keep their colours, as on the board
    if (kind === 2) { this.cv.play(buf, p + 2, rd16(buf, p)); return; }
    const out = this.fb, N = W * H;
    let i = 0, lastIn = 0xFFFF, lastOut = 0;           // as on the board: a frame whose first run is pure white starts it black
    while (i < N && p + 3 <= end) {
      let n = buf[p];
      let v = (buf[p + 1] << 8) | buf[p + 2]; p += 3;
      if (v !== lastIn) { lastIn = v; lastOut = this.recolor(v); }
      v = lastOut;
      if (i + n > N) n = N - i;
      out.fill(v, i, i + n);
      i += n;
    }
  }

  // ---------- the player: always inside one sequence; a new target waits for it to finish ----------
  startSeq(s) {
    const A = this.A;
    this.curSeq = s; this.seqStart = this.millis(); this.lastFrame = -1; A.srcs[A.src[s]].used = this.seqStart;
    // for the idle clock a fidget is idling, any other act something happening
    if (A.kind[s] === EVENT) { if (A.name[s].startsWith('fidget_')) this.idleFidgets++; else { this.idleSince = this.seqStart; this.idleFidgets = 0; } }
  }
  nextHop(a, b) {
    const A = this.A;
    if (A.transOf[a][b] >= 0) return A.transOf[a][b];
    if (A.base[a] !== a) return A.transOf[a][A.base[a]];
    if (A.base[b] !== b && A.transOf[a][A.base[b]] >= 0) return A.transOf[a][A.base[b]];
    return -1;
  }
  variantFor(e, m) {                                           // act e as drawn for mood m (name_<mood>, else its base mood's), or -1
    const A = this.A, n = A.name[e], u = n.lastIndexOf('_');
    let e2 = -1;
    if (u > 0) { e2 = this.eventIndex(n.substring(0, u) + '_' + A.moodName[m]); if (e2 < 0) e2 = this.eventIndex(n.substring(0, u) + '_' + A.moodName[A.base[m]]); }
    return e2;
  }
  settle(m) {                                                  // arrived in mood m's loop
    const A = this.A;
    this.curMood = m;
    if (this.follow >= 0) { const f = this.follow; this.follow = -1; if (A.from[f] === m) return this.startSeq(f); }
    if (this.moodAfter >= 0 && this.pendingEvent < 0) { this.target = this.moodAfter; this.moodAfter = -1; }   // the act it waited for has played
    if (this.target !== m) {
      const h = this.nextHop(m, this.target);
      if (h >= 0) return this.startSeq(h);
      this.problem(`no transition drawn from ${A.moodName[m]} toward ${A.moodName[this.target]}: the board cuts`);
      this.curMood = m = this.target;                          // nothing drawn for this route: cut
    }
    // an act queued for a mood the board never settled in: the same act drawn for the mood it landed in (name_<mood>)
    if (this.pendingEvent >= 0 && A.from[this.pendingEvent] !== m) {
      const e2 = this.variantFor(this.pendingEvent, m);
      this.pendingEvent = e2;
      if (e2 < 0) this.pendingThen = -1;
    }
    if (this.pendingEvent >= 0 && A.from[this.pendingEvent] === m) {
      const e = this.pendingEvent;
      this.pendingEvent = -1; this.follow = this.pendingThen; this.pendingThen = -1;
      return this.startSeq(e);
    }
    if (m !== this.loopMood) { this.loopMood = m; this.loopSince = this.millis(); }   // an act played from a mood and back does not restart its clock
    this.startSeq(A.loopOf[m]);
  }
  setTarget(m) {
    if (m < 0) { this.problem('asked for a mood this art does not have (the board would read out of bounds)'); return; }
    this.target = m;
    if (this.A.kind[this.curSeq] === LOOP) this.settle(this.curMood);
  }
  problem(text) {
    if (!this.problems.includes(text)) this.problems.push(text);
  }

  // pickable(), moodTier() and pickAct(): the board's own choice of an act (a tap's, a fidget's) from whatever the art
  // and the clips hold: named prefix*, or for a tap one of a tap reaction's clip; never `except`; drawn for the target
  // mood if any is (else its base mood, else any); never the one chosen last time while there is another. '' if none.
  pickable(i, prefix, except) {
    const A = this.A;
    if (A.kind[i] !== EVENT || A.name[i] === except) return false;
    const tapClip = A.srcs[A.src[i]].tap && prefix === 'tap_';
    return (A.name[i].startsWith(prefix) || tapClip) && this.eventIndex(A.name[i]) === i;    // each name once: its newest
  }
  moodTier(i) { const A = this.A; return A.from[i] === this.target ? 0 : A.from[i] === A.base[this.target] ? 1 : 2; }
  pickAct(prefix, except, last) {                              // last: 'lastTapAct' or 'lastFidgetAct', the board's memory of it
    const A = this.A;
    let tier = 3, n = 0, fresh = 0;
    for (let i = 0; i < A.nSeqs; i++) if (this.pickable(i, prefix, except)) tier = Math.min(tier, this.moodTier(i));
    for (let i = 0; i < A.nSeqs; i++) if (this.pickable(i, prefix, except) && this.moodTier(i) === tier) { n++; if (A.name[i] !== this[last]) fresh++; }
    if (!n) return '';
    let k = this.random(fresh ? fresh : n);
    for (let i = 0; i < A.nSeqs; i++)
      if (this.pickable(i, prefix, except) && this.moodTier(i) === tier && (!fresh || A.name[i] !== this[last]) && k-- === 0) return (this[last] = A.name[i]);
    return '';
  }
  playEvent(n, then = -1) {                                    // false if there's no such act; then: one to go on to at once
    const A = this.A;
    if (this.clockOn()) return false;                          // the clock queues its own two acts (clockStep)
    if (n === 'tap') n = this.pickAct('tap_', 'tap_dizzy', 'lastTapAct');     // dizzy is its patience run out, not an answer to a tap
    else if (n === 'fidget') n = this.pickAct('fidget_', '', 'lastFidgetAct');
    if (!n.length) return false;
    let e = this.eventIndex(n);
    if (e < 0) {                                               // a name resolves per mood to the one drawn for it: name_idle, name_working, ...
      e = this.eventIndex(n + '_' + A.moodName[this.target]);
      if (e < 0) e = this.eventIndex(n + '_' + A.moodName[A.base[this.target]]);
    }
    if (e < 0) return false;
    if (then < 0 && n === 'glyph_dissolve') then = this.eventIndex('glyph_form');   // it ends in the rain: it always forms again
    this.pendingEvent = e; this.pendingThen = then;
    if (this.target !== A.from[e]) this.setTarget(A.from[e]); else if (A.kind[this.curSeq] === LOOP) this.settle(this.curMood);
    return true;
  }

  // ---------- runDemo(): every mood and every act of the art, in turn ----------
  runDemo(now) {
    const A = this.A;
    if (!this.demo || now < this.demoNext) return;
    if (++this.demoStep % 2 === 0) {                           // a mood for six seconds, with its transitions
      this.demoMood = (this.demoMood + 1) % A.nMoods; this.setTarget(this.demoMood); this.demoNext = now + 6000;
      return;
    }
    for (let k = 0; k < A.nSeqs; k++) if (A.kind[this.demoAct = (this.demoAct + 1) % A.nSeqs] === EVENT) break;
    this.demoNext = now + 1000;
    if (A.kind[this.demoAct] === EVENT && this.playEvent(A.name[this.demoAct])) this.demoNext = now + Math.floor(A.len[this.demoAct] * 1000 / A.fps) + 3000;
  }

  // ---------- autoBehaviour(): fidgets with no bridge, alert to waiting, working to longhaul ----------
  autoBehaviour(now) {
    const A = this.A;
    if (this.demo || A.kind[this.curSeq] !== LOOP || this.target !== this.curMood) return;
    const m = A.moodName[this.curMood];
    if (m === 'idle' && this.pendingEvent < 0 && !this.hostAlive(now)) {     // with the bridge connected, it decides when to fidget
      if (!this.nextFidget) this.nextFidget = now + 40000 + this.random(50000);
      if (now > this.nextFidget) { this.nextFidget = 0; this.playEvent('fidget'); }
    } else this.nextFidget = 0;
    const next = m === 'alert' && now - this.loopSince > ESCALATE_MS ? this.moodIndex('waiting') : m === 'working' && now - this.loopSince > LONGHAUL_MS ? this.moodIndex('longhaul') : -1;
    if (next >= 0) this.setTarget(next);                        // only a mood the art has
  }

  // ---------- backlight(): dims gently at night ----------
  backlight(now) {
    if (now - this.blLast < 20) return;
    this.blLast = now;
    const night = this.A.kind[this.curSeq] === LOOP && this.A.moodName[this.curMood] === 'night';
    this.blLevel += ((night ? BL_NIGHT : BL_DAY) - this.blLevel) * 0.04;
    this.analogWrite(Math.trunc(this.blLevel));
  }

  // ---------- imuTask(): the motion sensor's samples, and the knocks found in them ----------
  // knock(): a knock at t, in the run of knocks (each 100 to 700 ms after the last: the second a double tap, the third
  // a triple) and as a tap (under 600 ms after a tap a knock is not a tap of its own; the third is the clock's). A run
  // with a knock given by "X" in it is marked: its triple never says yes to a new program.
  knock(t, given = false) {
    let third = false;
    if (!this.lastKnock || t - this.lastKnock >= KNOCK_MIN_MS) {
      const inRun = !!this.lastKnock && t - this.lastKnock <= KNOCK_GAP_MS;
      this.knocks = inRun ? this.knocks + 1 : 1;
      this.runGiven = (inRun && this.runGiven) || given;
      this.lastKnock = t;
      if (this.knocks === 2) this.doublePending = true;
      if (this.knocks === 3) { this.tripleGiven = this.runGiven; this.triplePending = true; third = true; }
    }
    if (!third && t - this.lastTap > TAP_GAP_MS) { this.lastTap = t; this.tapCount++; this.tapPending = true; }
  }
  // sample(): one jolt by the tap rule (over the threshold, on a cube standing still): a knock at once. A click on the
  // page comes here with no motion, so the cube's stillness is as of the last sample (still); the hand's samples come
  // through feelTo, where a jolt is judged as it begins (struck).
  sample(jolt, now = this.millis(), standing = this.mo.still) {
    if (jolt > this.peakJolt || now - this.peakAt > 4000) { this.peakJolt = jolt; this.peakAt = now; }
    if (jolt > this.tapThreshold && standing && (!this.lastInstant || now - this.lastInstant >= KNOCK_MIN_MS)) { this.lastInstant = now; this.knock(now); }   // struck lasts a few samples
  }
  // imuTask's motion, a sample a millisecond up to now (a page left in the background catches up on its last 2 s)
  feelTo(now) {
    if (this.imuAt < 0 || now - this.imuAt > 2000) this.imuAt = Math.max(0, now - 2000);
    for (let t = this.imuAt + 1; t <= now; t++) {
      const r = this.feel ? this.feel(t) : AT_REST;
      const mag = Math.sqrt(r[0] * r[0] + r[1] * r[1] + r[2] * r[2]), jolt = Math.abs(mag - this.avg);
      this.mo.tapG = this.tapThreshold;
      this.mo.step(r[0], r[1], r[2], r[3], r[4], r[5], 0.001, t);
      if (this.mo.shakePending) { this.shakeSecs = this.mo.shakeSecs; this.shakePending = true; this.mo.shakePending = false; }
      if (this.mo.movedPending) { this.movedPeak = this.mo.movedPeak; this.movedPending = true; this.mo.movedPending = false; }
      if (this.mo.spunPending) { this.spunTurns = this.mo.spunTurns; this.spunPending = true; this.mo.spunPending = false; }
      if (this.mo.twistPending) { this.twistDeg = this.mo.twistDeg; this.twistPending = true; this.mo.twistPending = false; }
      if (this.mo.turnPending) {
        const m = this.mo;
        this.turnReport = { out: m.turnOut, net: m.turnNet, all: m.turnAll, ms: m.turnMs, peak: m.turnPeak, moved: m.turnMoved, shook: m.turnShook, spun: m.turnSpun, twist: m.turnTwist };
        this.turnPending = true; m.turnPending = false;
      }
      if (this.mo.joltPending) {
        const m = this.mo;
        this.joltReport = { g: m.joltPeak, ms: m.joltMs, tilt: m.joltTilt, turn: m.joltTurn, rest: m.joltRest, ring: m.joltRing, as: ['ignored', 'tap', 'move', 'handled'][m.joltAs] };
        this.joltPending = true; m.joltPending = false;
      }
      this.avg += (mag - this.avg) * 0.008;
      this.sample(jolt, t, this.mo.struck);
      // a knock the tap rule missed (sideways, or soft for its jolt) counts once settled, from its start
      if (this.mo.knockPending) { this.mo.knockPending = false; if (!(this.lastInstant && this.lastInstant >= this.mo.knockAt - 20)) this.knock(this.mo.knockAt); }
    }
    this.imuAt = now;
  }
  // rollPicture(): the picture moved sideways by dx pixels, black coming in behind: how it rolls on the cube's floor
  rollPicture(dx) {
    const px = this.fb, n = W - Math.abs(dx);
    for (let y = 0; y < H; y++) {
      const row = y * W;
      if (n <= 0) { px.fill(0, row, row + W); continue; }
      if (dx > 0) { px.copyWithin(row + dx, row, row + n); px.fill(0, row, row + dx); }
      else { px.copyWithin(row, row - dx, row + W); px.fill(0, row + n, row + W); }
    }
  }

  // ---------- on its own: no bridge ----------
  hostAlive(now) { return this.hostSeen && now - this.lastHost < HOST_TIMEOUT_MS; }
  nightHour(h) { return NIGHT_FROM < NIGHT_UNTIL ? (h >= NIGHT_FROM && h < NIGHT_UNTIL) : (h >= NIGHT_FROM || h < NIGHT_UNTIL); }
  nightNow(now) {                                              // the bridge's clock (the emulator has no internet clock)
    if (this.clockBase < 0) return false;
    return this.nightHour(Math.floor(((this.clockBase + Math.floor((now - this.clockAt) / 1000)) % 86400) / 3600));
  }
  woke(now) { return this.wokenAt && now - this.wokenAt <= WOKEN_MS; }   // offline: a touch woke it a while ago
  asleep(now) { return (this.nightNow(now) && !this.woke(now)) || this.A.moodName[this.target] === 'night'; }   // it notices neither the bridge going nor coming back
  heardFromHost() {
    const was = this.offline, back = this.offline && this.hostSeen;     // it had the bridge before, and lost it
    this.lastHost = this.millis();
    if (this.antennaDark(this.lastHost)) { this.relinking = true; this.relinkAt = this.lastHost; }   // its ball lights again, with a ring
    this.hostSeen = true; this.offline = false;
    if (was) this.say('resync');                               // the bridge resends mood, colour and corner extras
    if (back && this.A.ok && !this.demo && !this.asleep(this.lastHost)) { if (this.clockOn()) this.helloOwed = true; else this.playEvent('hello'); }
  }
  runOffline(now) {
    if (!this.offline && !this.hostAlive(now)) {                 // lost the bridge: forget what it last told us, and go into the rain
      this.offline = true; this.offlineSince = now; this.relinking = false; this.helloOwed = false;
      this.ovWorking = this.ovWaiting = this.ovUnseen = 0;
      this.goalR = 255; this.goalG = 122; this.goalB = 69;
      if (!this.demo && !this.asleep(now)) this.playEvent('glyph_dissolve', this.eventIndex('glyph_form'));
    }
    if (!this.offline || this.demo) return;
    const want = this.moodIndex(this.nightNow(now) && !this.woke(now) ? 'night' : 'idle');
    if (want >= 0 && this.target !== want && this.pendingEvent < 0 && this.A.kind[this.curSeq] === LOOP) this.setTarget(want);
  }
  offlineMark(now) { return this.offline && !this.demo && now > OFFLINE_MARK_AFTER_MS; }
  // shown on its antenna when the art marks it, else in a corner
  antennaDark(now) { return this.A.anchors && this.offlineMark(now); }
  cornerMark(now) { return !this.A.anchors && this.offlineMark(now); }
  // antennaStep(): a number that changes whenever the antenna's drawing does: -1 nothing (the art's own ball), 0 the
  // ball dark, 1 + k the dark ball and the faint ring at step k, -2 - k the relink's ring at step k
  antennaStep(now) {
    if (this.antennaDark(now)) {
      const k = Math.floor(((now - this.offlineSince) >>> 0) % Math.floor(antenna.EVERY * 1000 / antenna.FPS) * antenna.FPS / 1000);
      return k < antenna.RING ? 1 + k : 0;
    }
    if (this.relinking && !this.offline) {
      const ms = (now - this.relinkAt) >>> 0;
      if (ms < 1000 && Math.floor(ms * antenna.FPS / 1000) < antenna.RELINK) return -2 - Math.floor(ms * antenna.FPS / 1000);
      this.relinking = false;
    }
    return -1;
  }
  drawAntenna(step) {                                          // over the frame just drawn, at the ball it marks
    const cv = this.cv, buf = this.antennaBuf;
    this.drawnOnAntenna = step === -1 || !cv.anchored ? null : step === 0 ? 'dark' : step > 0 ? 'ring' : 'relink';   // for the readouts and tests
    if (step === -1 || !cv.anchored) return;
    const n = step >= 0 ? antenna.offline(buf, cv.anchorX, cv.anchorY, cv.anchorR, step - 1)
                        : antenna.relink(buf, cv.anchorX, cv.anchorY, cv.anchorR, -2 - step);
    cv.play(buf, 0, n);
  }
  drawOfflineMark(now) {                                       // a little unplugged cable, reaching for its socket (art that does not mark its antenna)
    const g = this.gfx, t = now / 1000, k = 0.45 + 0.3 * Math.sin(t * 2.1);
    const c = color565(Math.trunc(255 * k), Math.trunc(241 * k), Math.trunc(220 * k));
    const px = 200 + Math.trunc(2.5 + 2.5 * Math.sin(t * 1.3));
    g.fillRect(186, 226, px - 186, 2, c);
    g.fillRoundRect(px, 221, 9, 12, 2, c);
    g.fillRect(px + 9, 223, 4, 2, c); g.fillRect(px + 9, 229, 4, 2, c);
    g.fillRoundRect(220, 219, 4, 16, 1, c);
  }

  // ---------- the clock (sheet 25): clockStep(), clockLeft(), clockNow(), drawClock() and what they use ----------
  clockOn() { return this.clockState !== CLOCK_OFF; }
  clockCovers() { return this.clockState >= CLOCK_FORMING; }  // the clock, not the player, is on the screen
  clockReady() { return this.face.found > 0; }
  clockTick(now) { const t = this.clockRain0 + Math.floor((now - this.clockRainAt) * this.A.fps / 1000); return t - (t % 2); }   // the rain's own time, on twos
  // timeNow(): the bridge's heartbeat (the emulator has no internet clock); null with none
  timeNow(now) {
    if (this.clockBase < 0) return null;
    const el = now - this.clockAt, sec = (this.clockBase + Math.floor(el / 1000)) % 86400;
    return { hh: Math.floor(sec / 3600), mm: Math.floor(sec / 60) % 60, ms: el % 1000 };
  }
  // stirred(): something happened, so the idle wait starts over and a clock that came on by itself goes
  stirred(now) {
    this.idleSince = now; this.idleFidgets = 0;
    if (this.clockWant && !this.clockByHand) { this.clockWant = false; this.say('clock off'); }
  }
  // idleClock(): the clock as a screen saver, on by itself after the idle wait, off as soon as it is not idle
  idleClock(now) {
    if (this.demo || this.curMood !== this.target || this.A.moodName[this.target] !== 'idle') return this.stirred(now);
    if (!this.clockWant && this.clockState === CLOCK_OFF && this.clockIdleMin && this.clockReady() && this.idleFidgets >= IDLE_FIDGETS && now - this.idleSince >= this.clockIdleMin * 60000) {
      this.clockWant = true; this.clockByHand = false; this.say('clock idle');
    }
  }
  clockForm(now, fresh, rain0) {
    if (fresh) { this.clockRainAt = now; this.clockRain0 = rain0; }
    this.clockState = CLOCK_FORMING; this.clockPhase = this.clockTick(now);
  }
  clockQueue(e) {                                              // an act of the art queued for the clock, nothing chained after it
    const A = this.A;
    this.pendingEvent = e; this.pendingThen = -1; this.follow = -1;
    if (this.target !== A.from[e]) this.setTarget(A.from[e]); else if (A.kind[this.curSeq] === LOOP) this.settle(this.curMood);
  }
  // clockGone(): Sage back from the clock: the hello owed to the bridge's return, then the act that took a screen saver away
  clockGone() {
    this.clockState = CLOCK_OFF;
    const hello = this.helloOwed && !this.offline && !this.asleep(this.millis()), act = this.actOwed ? this.eventIndex(this.actOwed) : -1;
    if (hello) this.playEvent('hello', act);
    else if (this.actOwed) this.playEvent(this.actOwed);
    this.helloOwed = false; this.actOwed = '';
  }
  // cutAct(): the act playing cut short, for the clock to come at once (three taps, a twist or C putting it on)
  cutAct() { const A = this.A; if (A.kind[this.curSeq] === EVENT) { this.pendingEvent = this.pendingThen = this.follow = -1; this.settle(A.to[this.curSeq]); } }
  clockStep(now) {
    const tp = this.clockState >= CLOCK_FORMING ? this.clockTick(now) - this.clockPhase : 0;
    switch (this.clockState) {
      case CLOCK_OFF: {
        if (!this.clockWant) break;
        const e = this.eventIndex('glyph_dissolve');
        if (e < 0) { this.clockForm(now, true, 0); break; }     // none drawn: the rain forms the time at once
        this.clockSeq = e; this.clockState = CLOCK_LEAVING;
        if (this.curSeq === e) { this.pendingEvent = -1; this.pendingThen = -1; this.follow = -1; break; }   // already going: the time after it
        this.clockQueue(e);
        break;
      }
      case CLOCK_LEAVING:
        if (this.curSeq !== this.clockSeq && this.pendingEvent !== this.clockSeq) this.clockForm(now, true, 0);   // the dissolve was lost
        break;
      case CLOCK_FORMING:
        if (tp >= CLOCK_FORM_TICKS) { this.clockState = this.clockWant ? CLOCK_SHOWING : CLOCK_UNFORMING; this.clockPhase = this.clockTick(now); }
        break;
      case CLOCK_SHOWING:
        if (!this.clockWant) { this.clockState = CLOCK_UNFORMING; this.clockPhase = this.clockTick(now); }
        break;
      case CLOCK_UNFORMING: {
        if (tp < CLOCK_UNFORM_TICKS) break;
        if (this.clockWant) { this.clockForm(now, false, 0); break; }
        const e = this.eventIndex('glyph_form'), back = this.target;
        if (e < 0) { this.clockGone(); break; }                 // none drawn: Sage is back at once
        this.clockSeq = e; this.clockState = CLOCK_RETURNING;
        this.clockQueue(e);
        if (back !== this.A.from[e]) this.moodAfter = back;      // then on to the mood it is in
        break;
      }
      case CLOCK_RETURNING:                                    // the rain holds until Sage's form starts
        if (this.curSeq === this.clockSeq || this.pendingEvent !== this.clockSeq) this.clockGone();
        break;
    }
  }
  clockLeft(s, now) {                                          // sequence s played to its end: after the dissolve, the time forms
    if (this.clockState === CLOCK_LEAVING && s === this.clockSeq) { const n = this.A.len[s]; this.clockForm(now, true, n - (n % 2)); }
  }
  // clockNow(): the four places, the colon, and the frame's key (the rain's tick and the colon), never a frame of the art's
  clockNow(now) {
    const t = this.timeNow(now), D = clockface.DASH;
    const chars = t ? [Math.floor(t.hh / 10), t.hh % 10, Math.floor(t.mm / 10), t.mm % 10] : [D, D, D, D];
    const colon = !t || t.ms < 500;                            // it blinks with the seconds; with no time, it stays
    return { chars, colon, key: 0x40000000 + (this.clockTick(now) * 2 + (colon ? 1 : 0)) % 0x40000000 };
  }
  // clockChanging(): a change starts when the time shown changes while the clock shows, in the same look, and ends after
  // its ticks; at night the soft rain, on the hour the big particles, else one of the three never the same as the last
  clockChanging(now) {
    const cf = clockface, m = this.moving;
    if (!this.clockCovers()) { m.way = -1; this.shownLook = -1; return; }
    const { chars } = this.clockNow(now), te = this.clockTick(now);
    if (this.clockState === CLOCK_SHOWING && this.shownLook === this.clockLook && chars.some((c, p) => c !== this.timeShown[p])) {
      let way;
      if (this.A.moodName[this.target] === 'night') way = cf.NIGHT_RAIN;
      else if (chars[2] === 0 && chars[3] === 0) way = cf.HOUR;
      else {
        const last = this.lastWay === cf.HOUR ? cf.PARTICLES : this.lastWay === cf.NIGHT_RAIN ? cf.RAIN_FALL : this.lastWay;
        if (last < 0) way = this.random(3); else { way = this.random(2); if (way >= last) way++; }
      }
      this.changeFrom = this.timeShown.slice();
      if (cf.prepare(m, this.clockLook, way, this.changeFrom, chars)) { this.changeAt = te; this.lastWay = way; }
    }
    if (m.way >= 0 && (this.clockState !== CLOCK_SHOWING || te - this.changeAt >= cf.changeTicks(m.way))) m.way = -1;
    this.timeShown = chars.slice(); this.shownLook = this.clockLook;
  }
  drawClock(now) {
    const { chars, colon } = this.clockNow(now), cf = clockface, changing = this.moving.way >= 0;
    const still = changing ? chars.map((c, p) => this.changeFrom[p] !== c ? cf.NONE : c) : null;
    const tp = this.clockTick(now) - this.clockPhase;
    let mode = cf.FULL, reveal = 1, rain = CLOCK_RAIN;
    if (this.clockState === CLOCK_FORMING) { mode = cf.FORM; reveal = cf.q(cf.ease(cf.seg(tp, 0, CLOCK_FORM_TICKS)), 0.02); rain = cf.q(0.9 - 0.65 * cf.seg(tp, 0, CLOCK_FORM_TICKS), 0.05); }
    else if (this.clockState === CLOCK_UNFORMING) { mode = cf.DISSOLVE; reveal = cf.q(1 - cf.ease(cf.seg(tp, 0, CLOCK_UNFORM_TICKS)), 0.02); rain = cf.q(0.25 + 0.65 * cf.seg(tp, 0, CLOCK_UNFORM_TICKS), 0.05); }
    else if (this.clockState === CLOCK_RETURNING) { mode = cf.DISSOLVE; reveal = 0; rain = 0.9; }
    cf.read(this.face, this.clockLook, still || chars, colon);
    const night = this.A.moodName[this.target] === 'night';
    const u = changing ? cf.clamp01((this.clockTick(now) - this.changeAt) / cf.changeTicks(this.moving.way)) : 0;
    const n = cf.frame(this.face, this.clockOut, mode, reveal, rain, night, this.clockTick(now), changing ? this.moving : null, u);
    glyphs.draw(this.fb, this.A.srcs[0].atlas, this.clockOut, 0, n);
    this.cv.anchored = false;
    this.clockShown = { state: CLOCK_STATES[this.clockState], mode, reveal, rain, chars, colon, ink: night ? 'green' : 'cream', glyphs: (n - 2) / 7,
      way: changing ? this.moving.way : null, u, still };    // for the tests
  }
  clockReply() {
    const { chars } = this.clockNow(this.millis()), c = p => chars[p] === clockface.DASH ? '-' : String(chars[p]);
    this.say(`ok clock=${!this.clockWant ? 'off' : this.clockByHand ? 'on' : 'idle'} look=${'abc'[this.clockLook]} idle=${this.clockIdleMin} time=${c(0)}${c(1)}:${c(2)}${c(3)}`);
  }

  // ---------- corner extras: overlayVisible() and drawOverlay() ----------
  overlayVisible(now = this.millis()) {                        // over the clock no mood shows, so every mark does
    if (this.cornerMark(now)) return true;
    const m = this.A.moodName[this.target], shown = !this.clockCovers();
    const workingMood = shown && (m === 'working' || m === 'longhaul'), alertMood = shown && (m === 'alert' || m === 'waiting');
    return (this.ovWorking > 0 && !workingMood) || this.ovWaiting >= 2 || (this.ovWaiting >= 1 && !alertMood) || (this.ovUnseen > 0 && !(shown && m === 'done'));
  }
  drawOverlay(now) {
    const g = this.gfx, m = this.A.moodName[this.target], t = now / 1000;
    const rgb = (r, gg, b) => color565(Math.trunc(r), Math.trunc(gg), Math.trunc(b));
    if (this.cornerMark(now)) this.drawOfflineMark(now);
    const shown = !this.clockCovers(), workingMood = shown && (m === 'working' || m === 'longhaul'), alertMood = shown && (m === 'alert' || m === 'waiting');
    if (this.ovWorking > 0 && !workingMood) {                  // bottom-left: three bouncing dots
      for (let i = 0; i < 3; i++) {
        const b = Math.max(0, Math.sin(t * 6 - i * 0.9));
        g.fillCircle(16 + i * 10, 226 - b * 4, 2.5, rgb(255 * (0.45 + 0.55 * b), 241 * (0.45 + 0.55 * b), 220 * (0.45 + 0.55 * b)));
      }
    }
    if (this.ovWaiting >= 2 || (this.ovWaiting >= 1 && !alertMood)) {        // top-left: amber dots, one per session waiting
      const pulse = 0.6 + 0.4 * Math.sin(t * 5);
      for (let i = 0; i < Math.min(this.ovWaiting, 5); i++) g.fillCircle(14 + i * 11, 14, 3.5, rgb(255 * pulse, 181 * pulse, 71 * pulse));
    }
    if (this.ovUnseen > 0 && !(shown && m === 'done')) {       // top-right: a sparkle for something finished, unseen
      for (let k = 0; k < Math.min(this.ovUnseen, 2); k++) {
        const s = (k ? 4 : 6) * (0.75 + 0.25 * Math.sin(t * 4 + k * 2)), x = 224 - k * 13, y = 16 + k * 6, c = rgb(200, 255, 210);
        g.fillTriangle(x, y - s, x + s * 0.3, y, x - s * 0.3, y, c); g.fillTriangle(x, y + s, x + s * 0.3, y, x - s * 0.3, y, c);
        g.fillTriangle(x - s, y, x, y - s * 0.3, x, y + s * 0.3, c); g.fillTriangle(x + s, y, x, y - s * 0.3, x, y + s * 0.3, c);
      }
    }
  }

  // ---------- a new program, only with a yes on the glass: askStart() ... askHands(), onAsk(), onAskState() ----------
  asking() { return this.askNow === ASK_WAITING || this.askNow === ASK_YES; }
  askStart() {
    this.askNow = ASK_WAITING; this.askAt = this.millis(); this.askWhy = '';
    this.knocks = 0; this.lastKnock = 0;                       // knocksOver(): taps from before never count toward its three
    this.say('update asked: tap the glass three times within 30 s');
  }
  askEnd(why) { this.askNow = ASK_NO; this.askWhy = why; this.lastFrame = -1; this.say(`update refused: ${why}`); }
  askStep(now) {
    if (this.askNow === ASK_WAITING && now - this.askAt >= ASK_MS) this.askEnd('no three taps on the glass within 30 s');
    else if (this.askNow === ASK_YES && now - this.askAt >= ARMED_MS) this.askEnd('the yes was given, but no program came within a minute');
  }
  askTaps(now) { const k = this.lastKnock; return k && now - k <= KNOCK_GAP_MS ? Math.min(this.knocks, 3) : 0; }
  askLeft(now) { return this.askNow === ASK_WAITING ? Math.floor(((ASK_MS - Math.min(now - this.askAt, ASK_MS)) * ask.STEPS + ASK_MS - 1) / ASK_MS) : 0; }
  askKey(now) { return 0x20000000 | (this.askNow === ASK_YES ? 1 << 12 : 0) | this.askTaps(now) << 8 | this.askLeft(now); }
  drawAsk(now) {
    const buf = ask.screen(this.askTaps(now), this.askLeft(now), this.askNow === ASK_YES);
    this.cv.play(buf, 0, buf.length);
    this.cv.anchored = false;
  }
  askHands() {                                                 // three taps by hand say yes; nothing else is answered or told
    if (this.triplePending) {
      this.triplePending = false;
      if (this.askNow === ASK_WAITING && !this.tripleGiven) { this.askNow = ASK_YES; this.askAt = this.millis(); this.lastFrame = -1; this.say('update confirmed'); }
    }
    this.tapPending = this.doublePending = this.twistPending = this.shakePending = this.spunPending = this.movedPending = false;
    this.reportMotion();
  }
  // onAsk(), onAskState(), and onAppData() with onUpdateDone(): the HTTP status and body the board answers with
  // (the emulator has no program to replace: a program it would take is answered and nothing more)
  onAsk() { this.askStart(); return { status: 202, body: 'ok, tap the glass three times within 30 s' }; }
  onAskState() {
    const gone = this.millis() - this.askAt;
    const left = this.askNow === ASK_WAITING ? Math.floor((ASK_MS - Math.min(gone, ASK_MS)) / 1000) : this.askNow === ASK_YES ? Math.floor((ARMED_MS - Math.min(gone, ARMED_MS)) / 1000) : 0;
    return { status: 200, body: { state: ASK_STATES[this.askNow], left, ...(this.askNow === ASK_NO ? { why: this.askWhy } : {}) } };
  }
  postApp() {
    if (this.askNow !== ASK_YES || this.millis() - this.askAt >= ARMED_MS) {
      const why = 'not confirmed on the device: ask with POST /update/ask, then tap the glass three times';
      this.say(`update refused: ${why}`);
      return { status: 403, body: 'err ' + why };
    }
    this.askNow = ASK_NONE;                                    // the yes is spent on this program
    return { status: 200, body: 'ok, restarting' };
  }
  // noArtLoop(): no drawings it can read, only the question shows, over the screen that says so
  noArtLoop(now) {
    this.askHands();
    const key = this.asking() ? this.askKey(now) : 0;
    if (key === (this.noArtShown || 0)) return;
    if (key) { this.drawAsk(now); this.present(this.fb); } else { this.fb.fill(0); this.present(this.fb); }
    this.noArtShown = key;
  }

  // ---------- serial: reply(), handleLine(), pollSerial() ----------
  reply() {
    const A = this.A, k = A.kind[this.curSeq];
    this.say(`ok mode=${this.demo ? 'demo' : this.offline ? 'offline' : 'direct'} target=${A.moodName[this.target]} playing=${A.name[this.curSeq]}(${k === LOOP ? 'loop' : k === TRANS ? 'transition' : 'event'}) fps=${this.fps.toFixed(1)} frames=${A.nFrames} seqs=${A.nSeqs} draw_ms=${this.slowestDraw.toFixed(0)}`);
    this.slowestDraw = 0;
  }
  handleLine(ln) {                                             // as over USB: no pairing
    ln = ln.trim();
    if (!ln.length) return;
    const cmd = ln[0];
    if (cmd === 'w') { this.say('err the emulator has no Wi-Fi to save'); return; }    // the board saves it and restarts
    if (cmd === 'W') { this.say('ok wifi=off'); return; }
    let arg = ln.substring(1).trim().toLowerCase();
    this.heardFromHost();
    if (cmd === 'h') { const s = toInt(arg); if (s >= 0 && s < 86400) { this.clockBase = s; this.clockAt = this.millis(); } return; }
    if (cmd === 's') {
      if (arg === 'demo' || arg === 'cycle') { this.demo = true; this.demoNext = 0; this.moodAfter = -1; return this.reply(); }
      const m = this.moodIndex(arg);
      if (m < 0) { this.say('err unknown mood'); return; }
      // repeating the current mood is a no-op, so the bridge can re-assert it without undoing the board's own escalation
      const cur = this.A.moodName[this.target], selfEscalated = cur === 'waiting' || cur === 'longhaul';
      const same = !this.demo && (m === this.target || (selfEscalated && this.A.base[this.target] === m));
      this.demo = false;
      // an act still waiting to play, with none drawn for this mood, would be lost on the way (the hello when the bridge
      // comes back during the rain): it plays first, and this mood follows it
      if (!same && this.pendingEvent >= 0 && this.A.from[this.pendingEvent] !== m && this.variantFor(this.pendingEvent, m) < 0) this.moodAfter = m;
      else if (!same) { this.moodAfter = -1; this.setTarget(m); }
      return this.reply();
    }
    if (cmd === 'e') {
      this.demo = false;
      if (this.clockOn()) {                                    // an act brings Sage back from a clock that came on by itself, and plays then
        if (!this.clockByHand && !arg.startsWith('fidget')) { this.stirred(this.millis()); this.actOwed = arg; this.say('ok after the clock'); return; }
        this.say('err the clock is showing'); return;
      }
      if (!this.playEvent(arg)) { this.say('err unknown event'); return; }
      return this.reply();
    }
    if (cmd === 'C') {
      if (arg.startsWith('idle')) {
        const v = arg.substring(4).trim();
        if (!/^\d{1,3}$/.test(v) || toInt(v) > 240) { this.say('err use: C idle <minutes, 0 to 240, 0 for never>'); return; }
        this.clockIdleMin = toInt(v);
        if (!this.clockIdleMin) this.stirred(this.millis());    // never: a screen saver showing goes too
      }
      else if (arg === 'a' || arg === 'b' || arg === 'c') this.clockLook = 'abc'.indexOf(arg);
      else if (arg.length && !['on', 'off', '1', '0'].includes(arg)) { this.say('err use: C [on|off|a|b|c|idle <minutes>]'); return; }
      else if (!this.clockReady()) { this.say("err the art has none of the rain's glyphs: no clock"); return; }
      else {
        const was = this.clockWant;
        this.clockWant = arg.length ? arg === 'on' || arg === '1' : !this.clockWant; this.clockByHand = true; this.idleSince = this.millis(); this.idleFidgets = 0;
        if (this.clockWant && !was && !this.clockOn()) this.cutAct();
      }
      return this.clockReply();
    }
    if (cmd === 'o') {
      const v = [0, 0, 0], parts = arg.split(/\s+/).filter(Boolean);
      for (let i = 0; i < 3 && i < parts.length; i++) { const x = parseInt(parts[i], 10); if (Number.isNaN(x)) break; v[i] = x; }   // sscanf "%d %d %d"
      this.ovWorking = Math.max(0, v[0]); this.ovWaiting = Math.max(0, v[1]); this.ovUnseen = Math.max(0, v[2]); this.lastFrame = -1;
      this.say(`ok overlay working=${this.ovWorking} waiting=${this.ovWaiting} unseen=${this.ovUnseen}`);
      return;
    }
    if (cmd === 'i') {
      const peak = this.millis() - this.peakAt > 4000 ? 0 : this.peakJolt;     // the board samples all the time; quiet samples read 0 here
      this.say(`ok imu=on peak=${peak.toFixed(2)}g taps=${this.tapCount} threshold=${this.tapThreshold.toFixed(2)}g`);
      return;
    }
    if (cmd === 'g') {
      const m = this.mo, f2 = v => v.toFixed(2), f1 = v => v.toFixed(1), f0 = v => v.toFixed(0);
      this.say(`ok up=${f2(m.upX)},${f2(m.upY)},${f2(m.upZ)} lean=${f1(m.lean)} pitch=${f1(m.pitch)} turn=${f0(m.turn)} spun=${f0(m.spinSoFar)} slide=${f0(m.slide)} move=${f2(m.linX)},${f2(m.linY)},${f2(m.linZ)} spin=${f0(m.spin)}`);
      return;
    }
    if (cmd === 'T') { const t = toFloat(arg); if (t > 0.05 && t < 4) this.tapThreshold = t; this.say(`ok threshold=${this.tapThreshold.toFixed(2)}g`); return; }
    if (cmd === 'c') {
      if (arg.startsWith('#')) arg = arg.substring(1);
      if (arg.length !== 6) { this.say('err bad colour'); return; }
      let c = parseInt(arg, 16);                               // strtol: leading hex digits, else 0
      if (Number.isNaN(c)) c = 0;
      this.goalR = (c >> 16) & 255; this.goalG = (c >> 8) & 255; this.goalB = c & 255;
      this.say(`ok colour ${c.toString(16).toUpperCase().padStart(6, '0')}`);
      return;
    }
    if (cmd === 'X') {                                         // as if the glass were tapped: one tap given straight, or a run of 2 or 3 knocks
      if (this.asking()) { this.say('err a new program is asking: only a hand on the glass answers it'); return; }
      const n = toInt(arg), now = this.millis();
      if (n === 2 || n === 3) for (let i = 0; i < n; i++) this.knock(now + i * KNOCK_MIN_MS, true); else this.tapPending = true;
      return;
    }
    if (cmd === 'M') { this.turnLog = toInt(arg) !== 0; this.say(`ok turnlog=${this.turnLog ? 1 : 0}`); return; }
    if (cmd === '?') return this.reply();
    this.say('err unknown command');
  }
  receive(text) { this.rx += text; }                           // bytes arriving on the serial line
  pollSerial() {
    const s = this.rx;
    this.rx = '';
    for (const ch of s) {
      if (ch === '\n' || ch === '\r') { if (this.lineBuf.length) this.handleLine(this.lineBuf); this.lineBuf = ''; }
      else if (this.lineBuf.length < 240) this.lineBuf += ch;
    }
  }

  // ---------- clips: POST /clip ----------
  clipBusy(si) { return [this.curSeq, this.pendingEvent, this.pendingThen, this.follow].some(s => s >= 0 && this.A.src[s] === si); }
  dropClip(si) {                                               // its sequences close up in the list and its memory is freed
    const A = this.A;
    let w = 0;
    for (let s = 0; s < A.nSeqs; s++) {
      if (A.src[s] === si) continue;
      if (w !== s) {
        A.kind[w] = A.kind[s]; A.from[w] = A.from[s]; A.to[w] = A.to[s]; A.src[w] = A.src[s]; A.len[w] = A.len[s];
        A.seqBuf[w] = A.seqBuf[s]; A.seq[w] = A.seq[s]; A.name[w] = A.name[s];
        if (this.curSeq === s) this.curSeq = w;
        if (this.pendingEvent === s) this.pendingEvent = w;
        if (this.pendingThen === s) this.pendingThen = w;
        if (this.follow === s) this.follow = w;
      }
      w++;
    }
    A.nSeqs = w; this.win.forget(); A.srcs[si] = newSrc();
  }
  dropOldestClip() {                                           // the clip played longest ago; false if none can go
    const A = this.A;
    let old = -1;
    for (let i = 1; i < MAX_SRC; i++) if (A.srcs[i].own && !A.srcs[i].tap && !this.clipBusy(i) && (old < 0 || ((A.srcs[i].used - A.srcs[old].used) | 0) < 0)) old = i;
    if (old < 0) return false;
    this.say(`clip gone ${A.srcs[old].name}`);
    this.dropClip(old);
    return true;
  }
  addClip(buf, name, tap) {                                    // '' or what went wrong; a clip of a name already there replaces it
    const A = this.A;
    name = name.toLowerCase();
    if (!name.length) return 'a clip needs a name (X-Sage-Name)';
    for (let i = 1; i < MAX_SRC; i++) if (A.srcs[i].own && A.srcs[i].name === name) {
      if (this.clipBusy(i)) return 'that clip is playing, try again';
      this.dropClip(i);
    }
    for (;;) {
      let si = -1;
      for (let i = 1; i < MAX_SRC && si < 0; i++) if (!A.srcs[i].own) si = i;
      if (si > 0 && this.parseArt(buf, buf.length, si)) {
        Object.assign(A.srcs[si], { own: buf, name, used: this.millis(), tap });
        this.say(`clip ${name}: ${buf.length} bytes`);
        return '';
      }
      if (si > 0) A.srcs[si] = newSrc();
      if (!this.dropOldestClip()) return 'not a clip it can read';     // with nothing left to drop, the clip itself is the problem
    }
  }
  // onClipData() and onClipDone(): the HTTP status and body the board answers with
  postClip(buf, name, tap = false) {
    let err = '';
    if (!this.A.ok) err = 'it has no drawings to add it to';
    else if (!buf.length || buf.length > CLIP_MAX_BYTES) err = 'missing X-Sage-Size, or over 2 MB';
    else err = this.addClip(buf, name, tap);
    return err ? { status: 400, body: 'err ' + err } : { status: 200, body: 'ok' };
  }
  clips() {
    const out = [];
    for (let i = 1; i < MAX_SRC; i++) if (this.A.srcs[i].own) out.push({ slot: i, name: this.A.srcs[i].name, tap: this.A.srcs[i].tap, used: this.A.srcs[i].used });
    return out;
  }

  // reportMotion(): the jolt and turn reports, with "M 1"
  reportMotion() {
    if (this.joltPending) {
      this.joltPending = false;
      const r = this.joltReport;
      if (this.turnLog) this.say(`jolt g=${r.g.toFixed(2)} ms=${r.ms} tilt=${r.tilt.toFixed(0)} turn=${r.turn.toFixed(0)} rest=${r.rest} ring=${r.ring} as=${r.as}`);
    }
    if (this.turnPending) {
      this.turnPending = false;
      const r = this.turnReport, n = v => v.toFixed(0);
      if (this.turnLog) this.say(`turn out=${n(r.out)} net=${n(r.net)} all=${n(r.all)} ms=${r.ms} peak=${n(r.peak)} moved=${r.moved.toFixed(2)} shook=${+r.shook} spun=${+r.spun} twist=${+r.twist}`);
    }
  }
  // hands(): what a hand did, answered as Sage or the clock answers it (the question of a new program takes it instead)
  hands() {
    if (this.tapPending) {
      this.tapPending = false;
      if (!this.clockOn()) {                                   // the clock takes no taps: none is answered, none told
        this.say('tap');                                       // the bridge decides what a tap means, and its mind what plays
        if (this.offline) { this.wokenAt = this.millis(); this.playEvent('tap'); }  // on its own, it answers itself, and is awake a while
      }
      const saver = this.clockWant && !this.clockByHand;
      this.stirred(this.millis());                             // a clock that came on by itself goes, and the tap is spent on that
      if (saver) { this.knocks = 0; this.lastKnock = 0; }      // and it never counts toward three
    }
    if (this.doublePending) {
      this.doublePending = false;
      if (this.clockWant) {                                    // a double tap takes the clock away, however it came on
        this.clockWant = false; this.idleSince = this.millis(); this.idleFidgets = 0; this.say('clock off');
        this.knocks = 0; this.lastKnock = 0;                   // and those knocks never count toward three
      }
    }
    if (this.triplePending) {
      this.triplePending = false;
      this.say('taps 3');
      if (!this.clockOn() && !this.clockWant && this.clockReady()) {   // three taps while Sage shows: the clock, by hand
        this.cutAct();                                         // the tap's answer cut short
        this.clockWant = true; this.clockByHand = true; this.idleSince = this.millis(); this.idleFidgets = 0; this.say('clock on');
      }
    }
    this.reportMotion();
    if (this.twistPending) {
      this.twistPending = false;
      this.say(`twist ${this.twistDeg.toFixed(0)}`);           // twisted a quarter out and back and let go: the clock's knob
      this.idleSince = this.millis(); this.idleFidgets = 0;
      if (this.clockReady()) {
        this.clockWant = !this.clockWant; this.clockByHand = true;
        if (this.clockWant && !this.clockOn()) this.cutAct();  // an act playing cut short, as three taps do
        this.say(this.clockWant ? 'clock on' : 'clock off');
      }
    }
    if (this.shakePending) {
      this.shakePending = false;
      const secs = this.shakeSecs;
      this.say(`shake ${secs.toFixed(1)}`);                    // the bridge's mind decides: dizzy, loosened into glyphs, or cross
      if (this.clockWant) { this.clockWant = false; this.say('clock off'); }   // a shake takes the clock away, however it came on
      const sage = !this.clockOn();                            // with the clock on, the shake does only that
      this.stirred(this.millis());
      if (this.offline && sage) { this.wokenAt = this.millis(); this.playEvent(secs >= 3 ? 'glyph_dissolve' : 'tap_dizzy'); }
    }
    if (this.spunPending) {
      this.spunPending = false;
      this.say(`spun ${this.spunTurns.toFixed(1)}`);           // the bridge's mind decides: dizzy, or cross if overdone
      this.stirred(this.millis());
      if (this.offline) { this.wokenAt = this.millis(); this.playEvent('tap_dizzy'); }
    }
    if (this.movedPending) {
      this.movedPending = false;
      const g = this.movedPeak;
      this.say(`moved ${g.toFixed(2)}`);                       // the bridge's mind decides; asleep, it wakes, crosser the harder
      this.stirred(this.millis());
      if (this.offline) {
        const was = this.asleep(this.millis());
        this.wokenAt = this.millis();
        if (was) this.playEvent(g < 0.3 ? 'cam_wake' : g < 0.7 ? 'tap_dizzy' : 'sulk');
      }
    }
  }

  // ---------- loop() ----------
  loop() {
    this.pollSerial();
    this.feelTo(this.millis());
    this.askStep(this.millis());
    if (!this.A.ok) { this.noArtLoop(this.millis()); return; }
    const A = this.A;
    if (this.asking()) this.askHands(); else this.hands();
    const now = this.millis();                                 // read after the tap: an act started this pass must not look old
    this.runDemo(now); this.runOffline(now); this.autoBehaviour(now); this.idleClock(now); this.clockStep(now); this.clockChanging(now); this.backlight(now);
    const age = (now - this.seqStart) | 0;                     // signed: something started after 'now' is age 0
    let tick = age > 0 ? Math.floor((Math.imul(age, A.fps) >>> 0) / 1000) : 0;   // uint32 arithmetic, as on the board
    if (A.kind[this.curSeq] !== LOOP && tick >= A.len[this.curSeq]) { this.clockLeft(this.curSeq, now); this.settle(A.to[this.curSeq]); tick = 0; }
    const cur = this.curSeq;
    const pos = A.kind[cur] === LOOP ? tick % A.len[cur] : Math.min(tick, A.len[cur] - 1);
    const idx = rd16(A.seqBuf[cur], A.seq[cur] + 2 * pos);
    if (now - this.lastFade >= 30 && (Math.abs(this.goalR - this.tintR) + Math.abs(this.goalG - this.tintG) + Math.abs(this.goalB - this.tintB)) > 1.5) {
      this.lastFade = now;                                     // fade the body colour toward its goal (~1 s)
      this.tintR += (this.goalR - this.tintR) * 0.12; this.tintG += (this.goalG - this.tintG) * 0.12; this.tintB += (this.goalB - this.tintB) * 0.12;
      this.lastFrame = -1;
    }
    const asked = this.asking();                               // the question of a new program covers everything else
    const overlayTick = Math.floor(now / 100), ov = !asked && this.overlayVisible(now);    // corner extras animate at ~10 fps
    const ant = asked ? -1 : this.antennaStep(now);           // its antenna at 24 steps a second while a ring goes out
    // While its body answers a tilt or a push it shows its balance (sheet 20) instead of what plays, which goes on
    // underneath; it rolls by the whole picture moving sideways.
    const m = this.mo, l = m.lean, lv = m.leanRate, sl = m.slide;
    const pl = this.balanceBoth ? m.pitch : 0, pv = this.balanceBoth ? m.pitchRate : 0, tl = this.balanceTurn ? m.turn : 0, tv = this.balanceTurn ? m.turnRate : 0;
    if (!this.clockOn() && this.balanceSeq >= 0 && (Math.abs(l) >= POISE_DEG || Math.abs(lv) >= POISE_DPS || Math.abs(sl) >= POISE_PX || Math.abs(pl) >= POISE_DEG ||
      Math.abs(pv) >= POISE_DPS || Math.abs(tl) >= POISE_TURN || Math.abs(tv) >= POISE_TURN_DPS)) {   // the same balance a knock is refused in
      this.balancing = true; this.settledAt = now;
    } else if (this.balancing && (this.clockOn() || now - this.settledAt > 300)) this.balancing = false;    // with the clock on, its body does not answer
    let src = A.src[cur], shown = idx;
    if (this.balancing) {                                      // the axis that moves it most (a turn counts half: its range is wider)
      let axis = Math.abs(pl) > Math.abs(l) ? 1 : 0;
      if (Math.abs(tl) / 2 > Math.max(Math.abs(l), Math.abs(pl))) axis = 2;
      const a = axis === 0 ? l : axis === 1 ? pl : tl, v = axis === 0 ? lv : axis === 1 ? pv : tv;
      const k = Math.max(-6, Math.min(6, lround(a / (axis === 2 ? TURN_DEG : BALANCE_DEG)))) + 6, mm = v < -40 ? 0 : v > 40 ? 2 : 1;
      src = A.src[this.balanceSeq]; shown = rd16(A.seqBuf[this.balanceSeq], A.seq[this.balanceSeq] + 2 * (axis * 3 * BALANCE_STEPS + 3 * k + mm));
    }
    const clockShown = this.clockCovers();
    const frame = asked ? this.askKey(now) : clockShown ? this.clockNow(now).key : (src << 16) | shown;
    const shift = asked || this.clockOn() || Math.abs(sl) < 2 ? 0 : lround(sl);
    if (frame !== this.lastFrame || ant !== this.lastAntenna || (ov && overlayTick !== this.lastOverlayTick) || shift !== this.drawnShift) {
      this.drawnShift = shift;
      this.lastOverlayTick = overlayTick;
      const began = this.micros();
      if (asked) this.drawAsk(now); else if (clockShown) this.drawClock(now); else { this.drawFrame(src, shown); this.clockShown = null; }
      if (shift) { this.rollPicture(shift); this.cv.anchorX += shift * 16; }
      this.drawAntenna(ant);
      this.drawMs = (this.micros() - began) / 1000;            // this machine's time, not the board's
      this.slowestDraw = Math.max(this.slowestDraw, this.drawMs);
      if (ov) this.drawOverlay(now);
      this.present(this.fb);
      this.lastFrame = frame; this.lastAntenna = ant;
      if (this.fpsT0 === null) this.fpsT0 = now;
      this.fpsN++;
      if (now - this.fpsT0 >= 2000) { this.fps = this.fpsN * 1000 / (now - this.fpsT0); this.fpsN = 0; this.fpsT0 = now; }
      this.shown = { seq: cur, pos, idx, at: now };
    }
  }

  // what the page's readouts and the tests look at
  state() {
    const A = this.A, k = A.kind[this.curSeq], now = this.millis();
    return {
      ok: A.ok, mode: this.demo ? 'demo' : this.offline ? 'offline' : 'direct',
      target: A.moodName[this.target], mood: A.moodName[this.curMood], playing: A.name[this.curSeq],
      kind: k === LOOP ? 'loop' : k === TRANS ? 'transition' : 'event', pending: this.pendingEvent >= 0 ? A.name[this.pendingEvent] : null,
      fps: this.fps, drawMs: this.drawMs, backlight: Math.trunc(this.blLevel),
      colour: [this.tintR, this.tintG, this.tintB].map(v => Math.round(v)), overlay: [this.ovWorking, this.ovWaiting, this.ovUnseen],
      offline: this.offline, heard: this.hostSeen ? now - this.lastHost : null, offlineMark: this.offlineMark(now), anchors: this.A.anchors, antenna: this.drawnOnAntenna, taps: this.tapCount,
      clock: this.clockBase < 0 ? null : (this.clockBase + Math.floor((now - this.clockAt) / 1000)) % 86400,
      clockChange: this.moving.way >= 0 ? ['particles', 'rain', 'decode', 'hour', 'night'][this.moving.way] : null,
      ask: { state: ASK_STATES[this.askNow], taps: this.askTaps(now), left: this.askLeft(now) },
      clockFace: { state: CLOCK_STATES[this.clockState], on: this.clockWant, by: this.clockByHand ? 'hand' : 'idle', look: 'abc'[this.clockLook], idle: this.clockIdleMin, glyphs: this.face.found },
      frames: A.nFrames, seqs: A.nSeqs, clips: this.clips(), problems: this.problems.slice(),
    };
  }
}
