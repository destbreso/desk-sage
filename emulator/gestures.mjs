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
  spin: { label: 'Spin', did: 'spun it round on the desk', seconds: 3.6, pose: t => ({ ry: spinDeg(t), x: tremble(t, 3.2), z: tremble(t + 0.37, 3.2), pivot: [0, 0, 0] }) },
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
// Spun by hand: four pushes of 0.8 s, each rising to 190 degrees a second and dying away (under the 200 a shake needs),
// about a turn in all. The hand trembles a little meanwhile: a perfectly smooth spin leaves the accelerometer still,
// and the board takes a still accelerometer for rest and learns the spin away as its gyroscope's bias.
const PUSHES = 4, PUSH_S = 0.8, PEAK_DPS = 190;
const spinDeg = t => {
  const u = Math.min(t, PUSHES * PUSH_S), k = Math.floor(u / PUSH_S), r = u - k * PUSH_S;
  const per = PEAK_DPS * 2 * PUSH_S / Math.PI;               // degrees a push covers
  return k * per + PEAK_DPS * PUSH_S / Math.PI * (1 - Math.cos(Math.PI * r / PUSH_S));
};
const tremble = (t, len) => t >= len ? 0 : 0.15 * Math.sin(2 * Math.PI * 9 * t) * Math.min(1, t / 0.1, (len - t) / 0.1);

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

// where a point of the device is in the world at this pose: turned about the pivot, then moved
export function place(p, v) {
  const R = rotation(p), c = p.pivot || [0, 0, 0], r = apply(R, [v[0] - c[0], v[1] - c[1], v[2] - c[2]]);
  return [c[0] + r[0] + (p.x || 0), c[1] + r[1] + (p.y || 0), c[2] + r[2] + (p.z || 0)];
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

// A gesture as it plays: started at a clock time (ms), its pose and its reading at any later time, at rest after it.
export class Hand {
  constructor() { this.g = null; this.at = 0; }
  start(name, now) { const g = GESTURES[name]; if (!g) return false; this.g = g; this.at = now; return true; }
  busy(now) { return !!this.g && (now - this.at) / 1000 < this.g.seconds; }
  pose(now) {
    if (!this.g) return {};
    const t = (now - this.at) / 1000;
    if (t >= this.g.seconds) { this.g = null; return {}; }
    return t < 0 ? {} : this.g.pose(t);
  }
  reading(now) {
    if (!this.busy(now)) { this.g = null; return REST; }
    const g = this.g, at = this.at;
    return reading(t => (t < 0 || t >= g.seconds ? {} : g.pose(t)), (now - at) / 1000);
  }
}
