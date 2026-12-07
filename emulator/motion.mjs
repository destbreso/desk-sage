// firmware/src/motion.h, line for line: which way is up, its body's balance on its treads, its roll across the cube's
// floor, and the shakes, moves, spins and twists it reports, from the motion sensor's samples. Stored values are rounded to
// float as the board keeps them; emulator/checks/motion_fidelity.mjs holds it to the header built for the Mac.

const f = Math.fround;
export const REST_Y = f(f(0.35) / f(1.0030)), REST_Z = f(f(0.94) / f(1.0030));
export const SWAY_HZ = 1.4, SWAY_DAMP = 0.2, PUSH_DEG = 35, LEAN_MAX = 32;
export const ROLL_PX = 8000, ROLL_DRAG = 2.5, ROLL_HOME = 5, ROLL_DOWNHILL = 0.3, ROLL_MAX = 112;
export const LEVEL_DEG = 3;
export const TURN_PER_DPS = 0.15, TURN_MAX = 65;
export const TWIST_DPS = 30, TWIST_MIN = 40, TWIST_MAX = 135, TWIST_BACK = 30, TWIST_SLACK = 40, TWIST_STILL_MS = 800;
export const TURN_REPORT_MIN = 15;
export const JOLT_QUIET_MS = 100, KNOCK_MS = 150, KNOCK_TILT = 4, KNOCK_TURN = 5;
export const REST_MS = 1500, LEAD_MS = 10, REST_COS = f(0.9998477);
export const POISE_DEG = 2, POISE_DPS = 40, POISE_PX = 3, POISE_TURN = 4, POISE_TURN_DPS = 60;
export const JOLT_IGNORED = 0, JOLT_TAP = 1, JOLT_MOVE = 2, JOLT_HANDLED = 3;

export class Motion {
  constructor() {
    this.upX = 0; this.upY = 0; this.upZ = 1; this.linX = 0; this.linY = 0; this.linZ = 0; this.spin = 0;
    this.lean = 0; this.leanRate = 0; this.slide = 0;
    this.pitch = 0; this.pitchRate = 0;
    this.turn = 0; this.turnRate = 0; this.spinSoFar = 0;
    this.shakePending = false; this.shakeSecs = 0;
    this.movedPending = false; this.movedPeak = 0;
    this.spunPending = false; this.spunTurns = 0;
    this.twistPending = false; this.twistDeg = 0;
    this.turnPending = false; this.turnOut = 0; this.turnNet = 0; this.turnAll = 0; this.turnPeak = 0; this.turnMoved = 0; this.turnMs = 0;
    this.turnShook = false; this.turnSpun = false; this.turnTwist = false;
    this.joltPending = false; this.joltPeak = 0; this.joltTilt = 0; this.joltTurn = 0; this.joltMs = 0; this.joltRest = 0; this.joltRing = 0; this.joltAs = 0;
    this.knockPending = false; this.knockAt = 0; this.tapG = f(0.15);
    this.still = true; this.struck = false;
    // private, as motion.h has them
    this.first = true;
    this.dx = 0; this.dy = 0; this.dz = 1; this.bx = 0; this.by = 0; this.bz = 0;
    this.fx = 0; this.fy = 0; this.fz = 1; this.sx = 0; this.sy = 0; this.sz = 1;
    this.steadySince = 0; this.learned = 0;
    this.moveStart = 0; this.lastMove = 0; this.movePeak = 0; this.moveShook = false;
    this.th = 0; this.thv = 0; this.ph = 0; this.phv = 0;
    this.yh = 0; this.yhv = 0; this.yawRate = 0; this.moveSpin = 0; this.spinSum = 0;
    this.lastSpin = 0;
    this.twStart = 0; this.twStir = 0; this.twNet = 0; this.twPeak = 0; this.twAll = 0; this.twFast = 0; this.twMoved = 0;
    this.brStart = 0; this.brLast = 0; this.brPeak = 0; this.brTurn = 0; this.bux = 0; this.buy = 0; this.buz = 1; this.moveReal = false;
    this.brStir = 0; this.brSince = 0; this.brRest = 0;
    this.restSince = 0; this.tapAt = 0; this.rax = 0; this.ray = 0; this.raz = 1;
    this.stirRun = 0; this.restBefore = 0;
    this.sp = 0; this.sv = 0;
    this.lastHard = 0; this.shakeStart = 0; this.shakeSaid = false;
  }

  // one sample: the accelerometer in g, the gyroscope in degrees a second, the time since the last sample in seconds
  // and the clock in milliseconds (uint32 on the board: the emulator's clock never wraps)
  step(x, y, z, gx, gy, gz, dt, ms) {
    x = f(x); y = f(y); z = f(z); gx = f(gx); gy = f(gy); gz = f(gz); dt = f(dt);
    const mag = f(Math.sqrt(x * x + y * y + z * z));
    if (mag > 0.2) {
      const ux = f(x / mag), uy = f(y / mag), uz = f(z / mag);
      if (this.first) { this.rax = this.dx = this.fx = this.sx = ux; this.ray = this.dy = this.fy = this.sy = uy; this.raz = this.dz = this.fz = this.sz = uz; this.first = false; }
      this.fx = f(this.fx + (ux - this.fx) * 0.05); this.fy = f(this.fy + (uy - this.fy) * 0.05); this.fz = f(this.fz + (uz - this.fz) * 0.05);
      this.sx = f(this.sx + (ux - this.sx) * 0.005); this.sy = f(this.sy + (uy - this.sy) * 0.005); this.sz = f(this.sz + (uz - this.sz) * 0.005);
      const steady = Math.abs(mag - 1) < 0.03 && Math.abs(this.fx - this.sx) + Math.abs(this.fy - this.sy) + Math.abs(this.fz - this.sz) < 0.01;
      if (!steady) this.steadySince = 0; else if (!this.steadySince) this.steadySince = ms;
      if (this.steadySince && ms - this.steadySince > 200) {
        const k = this.learned < 1000 ? 0.02 : 0.002;            // the first second at rest learns it fast
        this.bx = f(this.bx + (gx - this.bx) * k); this.by = f(this.by + (gy - this.by) * k); this.bz = f(this.bz + (gz - this.bz) * k); this.learned++;
      }
      const rad = f(0.0174533);
      const wx = f((gx - this.bx) * rad), wy = f((gy - this.by) * rad), wz = f((gz - this.bz) * rad);
      const { dx, dy, dz } = this;
      let nx = f(dx - (wy * dz - wz * dy) * dt), ny = f(dy - (wz * dx - wx * dz) * dt), nz = f(dz - (wx * dy - wy * dx) * dt);
      const trust = Math.abs(mag - 1) < 0.1 ? 0.02 : 0.002;   // at about 1000 samples a second: 50 ms, or 0.5 s mid-move
      nx = f(nx + (ux - nx) * trust); ny = f(ny + (uy - ny) * trust); nz = f(nz + (uz - nz) * trust);
      const n = f(Math.sqrt(nx * nx + ny * ny + nz * nz));
      this.dx = f(nx / n); this.dy = f(ny / n); this.dz = f(nz / n);
      this.upX = this.dx; this.upY = this.dy; this.upZ = this.dz;
      this.linX = f(x - this.dx); this.linY = f(y - this.dy); this.linZ = f(z - this.dz);
      this.spin = f(Math.sqrt(wx * wx + wy * wy + wz * wz) / rad);
      let tilt = f(Math.atan2(this.dx, this.dy * REST_Y + this.dz * REST_Z) * 57.29578);
      const push = f(-(x - this.dx));
      tilt = tilt > LEVEL_DEG ? f(tilt - LEVEL_DEG) : tilt < -LEVEL_DEG ? f(tilt + LEVEL_DEG) : 0;
      const sacc = f(-ROLL_PX * push + ROLL_PX * ROLL_DOWNHILL * Math.sin(tilt * 0.01745329) - ROLL_DRAG * this.sv - ROLL_HOME * this.sp);
      this.sv = f(this.sv + sacc * dt); this.sp = f(this.sp + this.sv * dt);
      if (this.sp > ROLL_MAX) { this.sp = ROLL_MAX; if (this.sv > 0) this.sv = 0; } else if (this.sp < -ROLL_MAX) { this.sp = -ROLL_MAX; if (this.sv < 0) this.sv = 0; }
      this.slide = this.sp;
      const base = f(push + sacc / ROLL_PX);                     // what its base does, in g, beyond rolling free
      const w0 = f(2 * 3.14159265 * SWAY_HZ);
      this.thv = f(this.thv + (-w0 * w0 * (this.th + tilt + PUSH_DEG * base) - 2 * SWAY_DAMP * w0 * this.thv) * dt);
      this.th = f(this.th + this.thv * dt);
      if (this.th > LEAN_MAX) { this.th = LEAN_MAX; if (this.thv > 0) this.thv = 0; } else if (this.th < -LEAN_MAX) { this.th = -LEAN_MAX; if (this.thv < 0) this.thv = 0; }
      this.lean = this.th; this.leanRate = this.thv;
      // forward and back: toward you is (0, -REST_Z, REST_Y) in the sensor's axes
      const fwd = f(-this.dy * REST_Z + this.dz * REST_Y);
      let tiltP = f(Math.atan2(fwd, this.dy * REST_Y + this.dz * REST_Z) * 57.29578);
      tiltP = tiltP > LEVEL_DEG ? f(tiltP - LEVEL_DEG) : tiltP < -LEVEL_DEG ? f(tiltP + LEVEL_DEG) : 0;
      const pushP = f(-(y - this.dy) * REST_Z + (z - this.dz) * REST_Y);
      this.phv = f(this.phv + (-w0 * w0 * (this.ph + tiltP + PUSH_DEG * pushP) - 2 * SWAY_DAMP * w0 * this.phv) * dt);
      this.ph = f(this.ph + this.phv * dt);
      if (this.ph > LEAN_MAX) { this.ph = LEAN_MAX; if (this.phv > 0) this.phv = 0; } else if (this.ph < -LEAN_MAX) { this.ph = -LEAN_MAX; if (this.phv < 0) this.phv = 0; }
      this.pitch = this.ph; this.pitchRate = this.phv;
      // spun about the vertical: the turn along up, counterclockwise seen from above positive
      this.yawRate = f((wx * this.dx + wy * this.dy + wz * this.dz) / rad);
      this.yhv = f(this.yhv + (-w0 * w0 * (this.yh + TURN_PER_DPS * this.yawRate) - 2 * SWAY_DAMP * w0 * this.yhv) * dt);
      this.yh = f(this.yh + this.yhv * dt);
      if (this.yh > TURN_MAX) { this.yh = TURN_MAX; if (this.yhv > 0) this.yhv = 0; } else if (this.yh < -TURN_MAX) { this.yh = -TURN_MAX; if (this.yhv < 0) this.yhv = 0; }
      this.turn = this.yh; this.turnRate = this.yhv;
    }
    const linMag = f(Math.sqrt(this.linX * this.linX + this.linY * this.linY + this.linZ * this.linZ));
    const stir = linMag > 0.05 || this.spin > 15;
    const hard = linMag > 0.3 || this.spin > 200;
    if (hard) this.lastHard = ms;
    if (ms - this.lastHard > 330) {
      const lasted = this.shakeStart ? this.lastHard - this.shakeStart : 0;
      if (lasted >= 1000 && lasted < 3000 && !this.shakeSaid) { this.shakeSecs = f(lasted / 1000); this.shakePending = true; }
      this.shakeStart = 0;
    } else if (!this.shakeStart) this.shakeStart = ms;
    if (this.shakeStart && ms - this.shakeStart >= 3000 && !this.shakeSaid) { this.shakeSecs = 3; this.shakePending = true; this.shakeSaid = true; }
    if (this.shakePending) this.moveShook = true;
    const strength = Math.max(linMag, f(this.spin / 300));
    if (strength > 0.1) { this.lastMove = ms; if (!this.moveStart) { this.moveStart = ms; this.movePeak = 0; this.moveShook = false; this.moveSpin = 0; this.moveReal = false; } if (strength > this.movePeak) this.movePeak = strength; }
    // a jolt: the burst followed (and whether the cube stood still before it, and until when it stirred), then
    // classified once quiet
    if (strength > 0.1) {
      if (!this.brStart) {
        this.brStart = ms; this.brPeak = 0; this.brTurn = 0; this.bux = this.dx; this.buy = this.dy; this.buz = this.dz;
        this.brSince = this.stirRun && ms - this.stirRun <= LEAD_MS ? this.restBefore : this.restSince;   // stirred only just now: its own rise
        this.brRest = !this.brSince || ms - this.brSince > 9999 ? 9999 : ms - this.brSince;
      }
      this.brLast = ms;
      if (linMag > this.brPeak) this.brPeak = linMag;
    }
    if (this.brStart) {
      this.brTurn = f(this.brTurn + this.yawRate * dt);
      if (stir) this.brStir = ms;
      if (ms - this.brLast >= JOLT_QUIET_MS) {
        const dot = f(this.bux * this.dx + this.buy * this.dy + this.buz * this.dz), tilt = f(Math.acos(dot > 1 ? 1 : dot) * 57.29578);
        const lasted = this.brLast - this.brStart, ring = this.brStir - this.brLast;
        const as = lasted >= KNOCK_MS || tilt > KNOCK_TILT || Math.abs(this.brTurn) > KNOCK_TURN ? JOLT_MOVE : this.brPeak < this.tapG ? JOLT_IGNORED
          : this.brRest < REST_MS ? JOLT_HANDLED : JOLT_TAP;
        if (as === JOLT_TAP) { this.knockPending = true; this.knockAt = this.tapAt = this.brStart; this.restSince = this.brSince; }   // still at rest
        else { this.moveReal = true; this.restSince = ms; }
        this.stirRun = 0; this.rax = this.dx; this.ray = this.dy; this.raz = this.dz;
        Object.assign(this, { joltPending: true, joltPeak: this.brPeak, joltMs: lasted, joltTilt: tilt, joltTurn: this.brTurn, joltAs: as, joltRest: this.brRest, joltRing: ring });
        this.brStart = 0;
      }
    }
    if (this.moveStart) this.moveSpin = f(this.moveSpin + Math.abs(this.yawRate) * dt);
    if (Math.abs(this.yawRate) > 60) { this.spinSum = f(this.spinSum + Math.abs(this.yawRate) * dt); this.lastSpin = ms; }
    else if (this.spinSum > 0 && ms - this.lastSpin > 300) this.spinSum = Math.max(0, f(this.spinSum - 60 * dt));
    if (this.spinSum >= 270 && ms - this.lastSpin > 600) { this.spunTurns = f(this.spinSum / 360); this.spunPending = true; this.spinSum = 0; }
    this.spinSoFar = this.spinSum;
    if (this.moveStart && ms - this.lastMove > 500) {
      // a move that turned it a twist's worth or more is the turn's (a twist or a spin), not a move of its own
      if (this.lastMove - this.moveStart >= 100 && !this.moveShook && this.moveSpin < TWIST_MIN && this.moveReal) { this.movedPeak = this.movePeak; this.movedPending = true; }
      this.moveStart = 0;
    }
    // a twist: open from the first sample turning faster than TWIST_DPS, closed once nothing has moved for
    // TWIST_STILL_MS
    if (!this.twStart && Math.abs(this.yawRate) > TWIST_DPS) { this.twStart = ms; this.twNet = 0; this.twPeak = 0; this.twAll = 0; this.twFast = 0; this.twMoved = 0; }
    if (this.twStart) {
      this.twNet = f(this.twNet + this.yawRate * dt); this.twAll = f(this.twAll + Math.abs(this.yawRate) * dt);
      if (Math.abs(this.twNet) > Math.abs(this.twPeak)) this.twPeak = this.twNet;
      if (Math.abs(this.yawRate) > this.twFast) this.twFast = Math.abs(this.yawRate);
      if (linMag > this.twMoved) this.twMoved = linMag;
      if (stir) this.twStir = ms;
      const cut = this.shakePending || this.spunPending;        // a shake or a spin said: the turn was theirs
      if (cut || ms - this.twStir >= TWIST_STILL_MS) {
        const out = Math.abs(this.twPeak);
        const twist = !cut && out >= TWIST_MIN && out <= TWIST_MAX && Math.abs(this.twNet) <= TWIST_BACK && this.twAll <= f(2 * out + TWIST_SLACK);
        if (twist) { this.twistDeg = this.twPeak; this.twistPending = true; }
        if (out >= TURN_REPORT_MIN) {
          Object.assign(this, { turnOut: this.twPeak, turnNet: this.twNet, turnAll: this.twAll, turnMs: this.twStir - this.twStart, turnPeak: this.twFast,
            turnMoved: this.twMoved, turnShook: this.shakePending, turnSpun: this.spunPending, turnTwist: twist, turnPending: true });
        }
        this.twStart = 0;
      }
    }
    if (ms - this.lastHard > 2000) this.shakeSaid = false;
    // at rest since restSince (0: since it started) while no jolt is open: up near where it settled, nothing stirring,
    // its body not balancing unless only knocks moved it since it settled
    if (!this.brStart) {
      const poised = Math.abs(this.lean) < POISE_DEG && Math.abs(this.leanRate) < POISE_DPS && Math.abs(this.slide) < POISE_PX && Math.abs(this.pitch) < POISE_DEG &&
        Math.abs(this.pitchRate) < POISE_DPS && Math.abs(this.turn) < POISE_TURN && Math.abs(this.turnRate) < POISE_TURN_DPS;
      const knocked = !!this.tapAt && this.tapAt - this.restSince >= 0;
      const moved = f(this.rax * this.dx + this.ray * this.dy + this.raz * this.dz) < REST_COS || (!poised && !knocked);
      if (stir || moved) {
        if (moved) this.stirRun = 0;
        else if (!this.stirRun || ms - this.restSince > LEAD_MS) { this.restBefore = this.restSince; this.stirRun = ms; }   // a new run of stirring
        this.restSince = ms; this.rax = this.dx; this.ray = this.dy; this.raz = this.dz;
      }
    }
    this.still = !this.brStart && (!this.restSince || ms - this.restSince >= REST_MS);
    this.struck = !!this.brStart && ms - this.brStart <= LEAD_MS && this.brRest >= REST_MS;
  }
}
