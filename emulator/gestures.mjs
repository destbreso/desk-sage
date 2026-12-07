// The cube moved by a hand, for the demo's gestures: how it moves (its pose, a thousand times a second) and what the
// board's motion sensor reads as it does, in the sensor's own axes and in its own steps (int16 at 8192 to a g and 32
// to a degree a second, as main.cpp reads it). The page moves the 3D device by the pose, and the board's motion
// (motion.mjs) is fed the readings, so Sage answers a gesture through the firmware's own code.

export const HZ = 1000;
export const G_MM = 9806.65;                       // a g, in mm/s²

// The sensor's axes in the device's (x to your right, y up, z toward you): its z out of the board, which the stand
// tilts back, its y toward you along the board, its x to the left of the screen, so that up at rest reads as
// motion.h's REST_Y and REST_Z.
const RY = 0.35 / 1.003, RZ = 0.94 / 1.003;
const SX = [-1, 0, 0], SY = [0, RY, RZ], SZ = [0, RZ, -RY];
const SENSOR_AT = [0, 30, 1];                      // mm: on the board, under the cube
const HALF_W = 16.55, HALF_D = 25.3;               // the stand's base, from its middle

const ease = u => u <= 0 ? 0 : u >= 1 ? 1 : (1 - Math.cos(Math.PI * u)) / 2;
// a twist by hand, as a knob is turned and springs back: a quarter out in 0.75 s and back in 0.75 s (at most 188 degrees
// a second, under the 200 a shake counts), the hand trembling until it lets go, the cube facing you again
const TWIST_S = 0.75;
// a knock that rattles the cube on a metal desk: 0.4 mm at 40 Hz dying away in 35 ms, about 2.5 g at first, over 0.1 g
// for some 110 ms, the cube where it was
const rattle = t => 0.4 * Math.exp(-t / 0.035) * Math.sin(2 * Math.PI * 40 * t);
// a nudge by hand: 30 mm in 0.3 s, as fast up as down (0.14 g all the way), held 0.5 s, and back the same way
const push = (u, d = 30) => u <= 0 ? 0 : u >= 1 ? d : u < 0.5 ? 2 * d * u * u : d - 2 * d * (1 - u) * (1 - u);
const nudgeX = t => t < 0.3 ? push(t / 0.3) : t < 0.8 ? 30 : push(1 - (t - 0.8) / 0.3);
// out over `rise` seconds, held, and back over `rise`
const outAndBack = (t, rise, hold) => t < rise ? ease(t / rise) : t < rise + hold ? 1 : ease(1 - (t - rise - hold) / rise);

// Each gesture: its length in seconds and its pose at t: tilt about the device's z (positive: its top to your left),
// tip about its x (positive: its top toward you), turn about its y (positive: counterclockwise seen from above), in
// degrees; where it has moved, in mm; and the point it turns about.
export const GESTURES = {
  'tilt-left': { label: 'Tilt ◀', did: 'tilted it to the left', seconds: 2.6, pose: t => ({ rz: 15 * outAndBack(t, 0.45, 1.7), pivot: [-HALF_W, 0, 0] }) },
  'tilt-right': { label: 'Tilt ▶', did: 'tilted it to the right', seconds: 2.6, pose: t => ({ rz: -15 * outAndBack(t, 0.45, 1.7), pivot: [HALF_W, 0, 0] }) },
  'tip-toward': { label: 'Tip toward you', did: 'tipped it toward you', seconds: 2.6, pose: t => ({ rx: 12 * outAndBack(t, 0.45, 1.7), pivot: [0, 0, HALF_D] }) },
  'tip-away': { label: 'Tip away', did: 'tipped it away from you', seconds: 2.6, pose: t => ({ rx: -12 * outAndBack(t, 0.45, 1.7), pivot: [0, 0, -HALF_D] }) },
  slide: { label: 'Slide', did: 'slid it and stopped it, and back', seconds: 3.2, pose: t => ({ x: -slideX(t) }) },
  shake: { label: 'Shake', did: 'shook it', seconds: 1.8, pose: t => ({ x: shakeX(t, 1.6) }) },
  'shake-long': { label: 'Shake 3 s', did: 'shook it for 3 seconds', seconds: 3.6, pose: t => ({ x: shakeX(t, 3.4) }) },
  spin: { label: 'Spin', did: 'spun it round on the desk', seconds: 3.6, pose: t => ({ ry: spinDeg(t), x: tremble(t, 3.2), z: tremble(t, 3.2, 0.37), pivot: [0, 0, 0] }) },
  knock: { label: 'Knock', did: 'knocked hard on the glass, and the cube rattled', seconds: 0.4, pose: t => ({ x: rattle(t) }) },
  nudge: { label: 'Nudge', did: 'nudged it a little, and back', seconds: 1.4, pose: t => ({ x: -nudgeX(t) }) },
  twist: { label: 'Twist', did: 'twisted it a quarter and back, and let go', seconds: 2 * TWIST_S + 1.3,
    pose: t => ({ ry: 90 * (t < TWIST_S ? ease(t / TWIST_S) : 1 - ease(t / TWIST_S - 1)), x: tremble(t, 2 * TWIST_S), z: tremble(t, 2 * TWIST_S, 0.37), pivot: [0, 0, 0] }) },
};

// A push to your left (the coin is on the right) and a hard stop, a pause, and back the same way: its speed rises over 0.15 s to 220 mm/s and
// drops to nothing in 0.05 s (positions integrated once, a millisecond at a time).
const PUSH = (() => {
  const v = t => t < 0.15 ? 220 * ease(t / 0.15) : t < 0.19 ? 220 : t < 0.24 ? 220 * ease(1 - (t - 0.19) / 0.05) : 0;
  const x = [0];
  for (let i = 1; i <= 300; i++) x.push(x[i - 1] + v((i - 0.5) / HZ) / HZ);
  return x;
})();
const pushAt = t => PUSH[Math.min(PUSH.length - 1, Math.max(0, Math.round(t * HZ)))];
const slideX = t => t < 1.6 ? pushAt(t) : PUSH[PUSH.length - 1] - pushAt(t - 1.6);
// side to side 6 mm at 6 Hz, coming in and dying away over 0.15 s
const shakeX = (t, len) => t >= len ? 0 : 6 * Math.sin(2 * Math.PI * 6 * t) * Math.min(1, t / 0.15, (len - t) / 0.15);
// Spun by hand: four pushes of 0.8 s, each rising to 177 degrees a second and dying away (under the 200 a shake needs),
// a whole turn in all, so the device ends where it began and never snaps back. The hand trembles a little meanwhile: a perfectly smooth spin leaves the accelerometer still,
// and the board takes a still accelerometer for rest and learns the spin away as its gyroscope's bias.
const PUSHES = 4, PUSH_S = 0.8, PEAK_DPS = 360 * Math.PI / (2 * PUSH_S * PUSHES);
const spinDeg = t => {
  const u = Math.min(t, PUSHES * PUSH_S), k = Math.floor(u / PUSH_S), r = u - k * PUSH_S;
  const per = PEAK_DPS * 2 * PUSH_S / Math.PI;               // degrees a push covers
  return k * per + PEAK_DPS * PUSH_S / Math.PI * (1 - Math.cos(Math.PI * r / PUSH_S));
};
// (the z axis a little out of step with x, and both coming in from nothing: a tremble that starts mid-swing is a jolt)
const tremble = (t, len, lag = 0) => t >= len ? 0 : 0.15 * Math.sin(2 * Math.PI * 9 * (t + lag)) * Math.min(1, t / 0.1, (len - t) / 0.1);

// ---------- the pose as a rotation and a translation ----------
const rad = Math.PI / 180;
function rotation(p) {                               // 3x3, rows, device to world: turn, then tip, then tilt
  const [cx, sx] = [Math.cos((p.rx || 0) * rad), Math.sin((p.rx || 0) * rad)];
  const [cy, sy] = [Math.cos((p.ry || 0) * rad), Math.sin((p.ry || 0) * rad)];
  const [cz, sz] = [Math.cos((p.rz || 0) * rad), Math.sin((p.rz || 0) * rad)];
  const Rx = [[1, 0, 0], [0, cx, -sx], [0, sx, cx]], Ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]], Rz = [[cz, -sz, 0], [sz, cz, 0], [0, 0, 1]];
  return mul(Ry, mul(Rx, Rz));
}
const mul = (A, B) => A.map(r => [0, 1, 2].map(j => r[0] * B[0][j] + r[1] * B[1][j] + r[2] * B[2][j]));
const apply = (R, v) => R.map(r => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const applyT = (R, v) => [0, 1, 2].map(j => R[0][j] * v[0] + R[1][j] * v[1] + R[2][j] * v[2]);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

// where the device is at this pose: turned on the desk (ry), tipped and tilted about the pivot (an edge it rests on, in
// its own axes), then moved; a point v of it goes to at + Ry (c + Rt (v - c)), which is R v + t
export function placement(p) {
  const R = rotation(p), Ry = rotation({ ry: p.ry }), c = p.pivot || [0, 0, 0], at = [p.x || 0, p.y || 0, p.z || 0];
  const yc = apply(Ry, c), rc = apply(R, c);
  return { R, t: [0, 1, 2].map(i => at[i] + yc[i] - rc[i]) };
}
export function place(p, v) {
  const { R, t } = placement(p), r = apply(R, v);
  return [r[0] + t[0], r[1] + t[1], r[2] + t[2]];
}
export { rotation };

// ---------- what the sensor reads ----------
const q16 = (v, k) => Math.max(-32768, Math.min(32767, Math.round(v * k))) / k;
// at t seconds into the pose function: [x, y, z] in g and [gx, gy, gz] in degrees a second, in the sensor's axes
export function reading(pose, t) {
  const h = 1 / HZ, p0 = pose(t - h), p1 = pose(t), p2 = pose(t + h);
  const s0 = place(p0, SENSOR_AT), s1 = place(p1, SENSOR_AT), s2 = place(p2, SENSOR_AT);
  const a = [0, 1, 2].map(i => (s2[i] - 2 * s1[i] + s0[i]) / (h * h) / G_MM);
  const R = rotation(p1), f = applyT(R, [a[0], 1 + a[1], a[2]]);              // the specific force, in the device's axes
  const M = mul(rotation(p2), [0, 1, 2].map(i => rotation(p0).map(r => r[i])));   // R2 * R0ᵀ, a turn of 2h
  const w = applyT(R, [(M[2][1] - M[1][2]) / (4 * h), (M[0][2] - M[2][0]) / (4 * h), (M[1][0] - M[0][1]) / (4 * h)]);
  return [q16(dot(SX, f), 8192), q16(dot(SY, f), 8192), q16(dot(SZ, f), 8192),
    q16(dot(SX, w) / rad, 32), q16(dot(SY, w) / rad, 32), q16(dot(SZ, w) / rad, 32)];
}
// at rest on the desk
export const REST = reading(() => ({}), 0);
// A knock as the board logged the author's on the desk, along the sensor's x: its peak (g), over 0.1 g for about
// `over` ms, ringing at 150 Hz and dying away, with a sample of its rise before it; dt in ms from the knock.
export const knockShape = (g, over) => {
  const tau = over / Math.log(g / 0.1);
  return dt => dt < -1 || dt >= 300 ? 0 : dt < 0 ? 0.07 : g * Math.exp(-dt / tau) * Math.cos(2 * Math.PI * 0.15 * dt);
};

// a gesture on top of where the hand left the device (moved or turned on the desk)
const compose = (a, b) => ({ rx: (a.rx || 0) + (b.rx || 0), rz: (a.rz || 0) + (b.rz || 0), ry: (a.ry || 0) + (b.ry || 0),
  x: (a.x || 0) + (b.x || 0), z: (a.z || 0) + (b.z || 0), pivot: b.pivot || a.pivot });

// A hand on the device, from the pointer. grab() says what it moves ('tilt': tilted and tipped, 'slide', 'turn'),
// drag() where the pointer asks the device to be, release() lets go: tilted, it falls back on its base; slid or
// turned, it stays where it was let go. The device follows as a hand moves it, a critically damped spring stepped a
// millisecond at a time, so what the sensor reads is a hand's move: wiggled fast, the board reads a shake. Held, it
// trembles a little, as in a hand (a still accelerometer is rest to the board, and a smooth turn would be learned away).
const KEYS = ['rx', 'rz', 'ry', 'x', 'z'], FOLLOW = 20;    // rad/s: it catches up in about a fifth of a second
const LIMIT = { rx: 25, rz: 30, x: 45, z: 32 };             // degrees, and mm on the Mac mini's top
const zero = () => ({ rx: 0, rz: 0, ry: 0, x: 0, z: 0 });
const clamp = (v, m) => Math.max(-m, Math.min(m, v));

// A gesture as it plays (a button), or the hand on the device: its pose and its reading at any clock time (ms).
export class Hand {
  constructor() {
    this.g = null; this.at = 0;
    this.p = zero(); this.v = zero(); this.target = zero(); this.t = -1; this.held = null; this.from = null; this.hist = [];
    this.tk = 0;                                             // how much it trembles: comes in and dies away over 0.1 s
  }
  // a new board: nothing playing, the device home and let go
  reset() { Object.assign(this, new Hand()); }
  start(name, now) { const g = GESTURES[name]; if (!g || this.moving(now)) return false; this.g = g; this.at = now; return true; }
  busy(now) { return !!this.g && (now - this.at) / 1000 < this.g.seconds; }
  // a gesture playing, the hand holding it, or the device still catching up with where it was let go
  moving(now) { this.follow(Math.round(now)); return this.busy(now) || !!this.held || !this.settled(); }
  settled() { return this.tk < 1e-3 && KEYS.every(k => Math.abs(this.v[k]) < 1e-3 && Math.abs(this.target[k] - this.p[k]) < 1e-3); }

  // ---------- the hand on the device ----------
  grab(kind, now) { if (this.busy(now)) return false; this.follow(Math.round(now)); this.held = kind; this.from = { ...this.target }; return true; }
  // dx, dy: how far the pointer moved since the grab, in px; mm: mm a px where the device is; right, toward: the
  // desk's directions to the screen's right and toward you, as unit [x, z]
  drag(dx, dy, now, mm = 0.15, right = [1, 0], toward = [0, 1]) {
    if (!this.held) return;
    this.follow(Math.round(now));
    const T = this.target, F = this.from;
    if (this.held === 'tilt') { T.rz = clamp(F.rz - dx * 0.25, LIMIT.rz); T.rx = clamp(F.rx + dy * 0.25, LIMIT.rx); }
    else if (this.held === 'turn') T.ry = F.ry + dx * 0.5;
    else {
      T.x = clamp(F.x + (right[0] * dx + toward[0] * dy) * mm, LIMIT.x);
      T.z = clamp(F.z + (right[1] * dx + toward[1] * dy) * mm, LIMIT.z);
    }
  }
  release(now) {
    this.follow(Math.round(now));
    if (this.held === 'tilt') this.target.rx = this.target.rz = 0;
    this.held = null;
  }
  // back where it started, on the Mac mini's middle, facing you (the shorter way round)
  home(now) {
    if (this.busy(now) || this.held) return;
    this.follow(Math.round(now));
    const turns = Math.round(this.p.ry / 360) * 360;
    this.p.ry -= turns; this.target.ry -= turns;
    for (const h of this.hist) h.pose.ry -= turns;
    Object.assign(this.target, zero());
  }
  // the spring, a millisecond at a time up to ms, each pose kept a while (the sensor reads around a time)
  follow(ms) {
    if (this.t < 0 || ms - this.t > 2000 || ms < this.t - 600) { this.t = ms - 1; this.hist.length = 0; }   // started, or the clock jumped
    if (!this.held && this.settled()) { this.t = Math.max(this.t, ms); this.hist.length = 0; return; }
    const w2 = FOLLOW * FOLLOW, d = 2 * FOLLOW, h = 1 / HZ;
    while (this.t < ms) {
      this.t++;
      for (const k of KEYS) { this.v[k] += (w2 * (this.target[k] - this.p[k]) - d * this.v[k]) * h; this.p[k] += this.v[k] * h; }
      this.tk += ((this.held ? 1 : 0) - this.tk) * 0.01;
      this.hist.push({ ms: this.t, pose: this.held_pose() });
      if (this.hist.length > 600) this.hist.splice(0, this.hist.length - 600);
    }
  }
  // its pose from the hand: tilted, it rests on the edge it tilts toward
  held_pose() {
    const { rx, rz, ry } = this.p, s = this.t / HZ, k = this.tk;
    const x = this.p.x + k * tremble(s, Infinity), z = this.p.z + k * tremble(s, Infinity, 0.37);
    return { rx, rz, ry, x, z, pivot: [rz > 0 ? -HALF_W : rz < 0 ? HALF_W : 0, 0, rx > 0 ? HALF_D : rx < 0 ? -HALF_D : 0] };
  }
  handAt(ms) {
    this.follow(ms);
    const H = this.hist;
    if (!H.length || ms > H[H.length - 1].ms || this.settled() && !this.held) return this.held_pose();
    if (ms <= H[0].ms) return H[0].pose;
    return H[H.length - 1 - (H[H.length - 1].ms - ms)].pose;
  }
  gestureAt(ms) {
    if (!this.g) return {};
    const t = (ms - this.at) / 1000;
    return t < 0 || t >= this.g.seconds ? {} : this.g.pose(t);
  }

  pose(now) {
    const ms = Math.round(now), p = compose(this.handAt(ms), this.gestureAt(ms));
    if (this.g && !this.busy(now)) this.g = null;
    return p;
  }
  reading(now) {
    if (!this.moving(now)) { this.g = null; return REST; }
    return reading(s => compose(this.handAt(Math.round(s * HZ)), this.gestureAt(s * HZ)), now / 1000);
  }
}
