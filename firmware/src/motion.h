// How the cube moves, from the motion sensor's samples (about 1000 a second): which way is up, its body's balance on
// its treads (sheets 19 to 23), its roll across the cube's floor, and the shakes, moves, spins and twists it reports. Plain C++
// with no hardware: main.cpp's imuTask feeds it, tools/motion_check.cpp runs it on the Mac, and the emulator
// (emulator/motion.mjs) mirrors it line for line.
#pragma once
#include <math.h>
#include <stdint.h>

namespace motion {

// Up at rest on this board is 0, 0.35, 0.94 in the sensor's axes, as a unit vector; the sensor's x points to the left
// of the screen.
constexpr float REST_Y = 0.35f / 1.0030f, REST_Z = 0.94f / 1.0030f;
constexpr float SWAY_HZ = 1.4f, SWAY_DAMP = 0.2f, PUSH_DEG = 35, LEAN_MAX = 32;
constexpr float ROLL_PX = 8000, ROLL_DRAG = 2.5f, ROLL_HOME = 5, ROLL_DOWNHILL = 0.3f, ROLL_MAX = 112;   // px/s² a g, 1/s, 1/s²
constexpr float LEVEL_DEG = 3;          // a desk a little off level, or the sensor a little off square, is not a tilt
constexpr float TURN_PER_DPS = 0.15f, TURN_MAX = 65;
// A twist on the desk (the clock's knob): turned a quarter one way and back, let go, so the cube faces you again. Out
// 60 to 135 degrees, back to within 30 of where it started, no more turning in all than out and back plus 40 (one
// twist, not a wiggle), then still for 0.8 s, so a hand that stops a moment at the quarter is still one twist. A spin
// goes one way and never comes back, and a quarter turn left turned does not come back either.
constexpr float TWIST_DPS = 30, TWIST_MIN = 40, TWIST_MAX = 135, TWIST_BACK = 30, TWIST_SLACK = 40;   // 40: the author's first twist went out 53
constexpr uint32_t TWIST_STILL_MS = 800;
constexpr float TURN_REPORT_MIN = 15;   // a turn that went out this far is reported when it closes, to read a hand by
// A jolt: a burst of moving (over 0.1 g, or a turn over 30 degrees a second), classified once it has been quiet for
// JOLT_QUIET_MS. A knock is short and leaves the cube standing as it stood, however hard it rattled: over the
// threshold under KNOCK_MS, up within KNOCK_TILT degrees, turned under KNOCK_TURN. A hand that moves the cube takes
// longer (the demo's slide is over 0.1 g for about 200 ms with its stop, its nudge as long) or leaves it tilted or
// turned. On the board a knock on the Mac mini's aluminium rattled for 100 ms and more, and was taken for a move.
constexpr uint32_t JOLT_QUIET_MS = 100, KNOCK_MS = 150;
constexpr float KNOCK_TILT = 4, KNOCK_TURN = 5;
// A knock is a tap only on a cube that stood still before it. A hand holding the cube jolts it as briefly, leaving it
// as it stood (held by its base and tipped slowly, the board took six jolts for taps and three of them for the clock),
// but a hand is seldom still for long: so the first knock of a run counts only after REST_MS at rest (up within
// REST_TILT degrees of where it settled, nothing over the stir level, its body not balancing; the run's own knocks, and
// what they did to its body, forgiven). A hand rocking the cube on the board held it still for 1131 ms between moves,
// and the knock that came then was a tap, so REST_MS is longer than a hand's pause. A knock's own rise, stirring the
// cube a sample or two before it is over 0.1 g, is no stirring before it: LEAD_MS. It is decided the moment the knock
// lands (the author chose taps at once): a hand held perfectly still for REST_MS and then knocked sharply counts. How
// long the cube stirs after the knock is measured and told, and decides nothing.
constexpr uint32_t REST_MS = 1500, LEAD_MS = 10;
constexpr float REST_COS = 0.9998477f;                       // cos(1 degree): REST_TILT
// its body balancing, as main.cpp draws it: lean or pitch, how fast they swing, its roll, its turn and how fast
constexpr float POISE_DEG = 2, POISE_DPS = 40, POISE_PX = 3, POISE_TURN = 4, POISE_TURN_DPS = 60;
enum JoltAs : uint8_t { JOLT_IGNORED = 0, JOLT_TAP = 1, JOLT_MOVE = 2, JOLT_HANDLED = 3 };

struct Motion {
  // Which way is up, in the sensor's axes (at rest the accelerometer reads 1 g upward): carried through a move by the
  // gyroscope and drawn toward what the accelerometer reads when that is about 1 g (a complementary filter), so a tilt
  // reads steady while the cube moves. lin is the rest of the acceleration (the move itself), in g; spin how fast it
  // turns, in degrees a second.
  float upX = 0, upY = 0, upZ = 1, linX = 0, linY = 0, linZ = 0, spin = 0;
  // Its body on the cube's floor (sheet 19). Its wheels roll free: the cube pushed, it stays behind; stopped, it rolls
  // on, as far as the speed it had (to the edge of the screen and no further), then brakes and drives back to the
  // middle, and on a tilted floor it rolls a little downhill. Its body is a damped pendulum on its treads that keeps
  // upright against the cube's tilt and lags only what its wheels do not take: rolling free it stays upright, braking
  // it tips. slide in pixels and lean in degrees as drawn (right and top to the right positive); the rates in degrees a
  // second.
  float lean = 0, leanRate = 0, slide = 0;
  // Forward and back (sheet 21): the same pendulum on the other axis, toward you positive; it does not roll that way.
  float pitch = 0, pitchRate = 0;
  // Spun on the desk (sheet 23): the cube turns under its treads and its body stays behind, turned against the spin
  // the faster it spins, and swings back to face you when it stops; degrees as the figure's yaw (positive: its face to
  // your right). Spun by hand it turns in pushes, so how far it turned is summed across them (spinSoFar) and forgotten
  // slowly (60 degrees a second while it is still): three quarters of a turn are reported once the spinning stops.
  float turn = 0, turnRate = 0, spinSoFar = 0;
  // Reported, each set here and cleared by whoever reads it:
  // a shake: moved hard (the move over 0.3 g or a turn over 200 degrees a second, with no lull longer than a third of
  // a second) for three whole seconds, at once ("shake 3.0") and not again until it has been calm for two seconds;
  // for one to three seconds, when it stops, with how long ("shake 1.8");
  bool shakePending = false; float shakeSecs = 0;
  // moved, short of a shake (slid, tilted, lifted, nudged), once it has settled, with how hard: the strongest move in g,
  // a turn counting a g for every 300 degrees a second. A tap is over in a few milliseconds; a move lasts a tenth of a
  // second or more;
  bool movedPending = false; float movedPeak = 0;
  // spun three quarters of a turn or more, with how many turns;
  bool spunPending = false; float spunTurns = 0;
  // twisted a quarter out and back and let go, with how far it went out (degrees, counterclockwise seen from above
  // positive). Never in the same turn as a shake or a spin, and not also a move.
  bool twistPending = false; float twistDeg = 0;
  // every turn it followed that went out 15 degrees or more, when it closes (main.cpp says it under "M 1"): how far it
  // went out (signed) and where it ended, how far it turned in all, for how long, its fastest turn (degrees a second),
  // the strongest move during it (g), and whether a shake, a spin or a twist was said as it closed
  bool turnPending = false; float turnOut = 0, turnNet = 0, turnAll = 0, turnPeak = 0, turnMoved = 0; uint32_t turnMs = 0;
  bool turnShook = false, turnSpun = false, turnTwist = false;
  // every jolt, classified (main.cpp says it under "M 1"): its peak move (g), how long it was over the threshold, how
  // far up moved (degrees), how far it turned, how long the cube had stood still before it (ms, at most 9999) and how
  // long it stirred after it (ms, told only); and a knock, with when it began, for a tap the jolt rule missed. A
  // knock-shaped jolt on a cube that did not stand still before it is "handled". A move made only of knocks is never
  // told as moved. tapG: the weakest knock that is a tap (main.cpp keeps it with the tap threshold).
  bool joltPending = false; float joltPeak = 0, joltTilt = 0, joltTurn = 0; uint32_t joltMs = 0, joltRest = 0, joltRing = 0; uint8_t joltAs = 0;
  bool knockPending = false; uint32_t knockAt = 0;
  float tapG = 0.15f;
  // whether a knock now would find the cube standing still (REST_MS at rest, as of this sample, and no jolt open), and
  // whether the jolt under way began on a cube standing still at most LEAD_MS ago: a knock, if it is sharp enough
  bool still = true, struck = false;

  // one sample: the accelerometer in g, the gyroscope in degrees a second, the time since the last sample in seconds
  // and the clock in milliseconds
  void step(float x, float y, float z, float gx, float gy, float gz, float dt, uint32_t ms) {
    float mag = sqrtf(x * x + y * y + z * z);
    if (mag > 0.2f) {
      if (first) { rax = dx = fx = sx = x / mag; ray = dy = fy = sy = y / mag; raz = dz = fz = sz = z / mag; first = false; }
      // At rest the gyroscope reads only its bias, which drifts with warmth. Rest is told by the accelerometer alone
      // (its direction holding still), never by the gyroscope against a bias it may have wrong: judged that way, a
      // bias off by 8 degrees a second was never learned again, and every tap read as the cube turning.
      fx += (x / mag - fx) * 0.05f; fy += (y / mag - fy) * 0.05f; fz += (z / mag - fz) * 0.05f;
      sx += (x / mag - sx) * 0.005f; sy += (y / mag - sy) * 0.005f; sz += (z / mag - sz) * 0.005f;
      bool steady = fabsf(mag - 1) < 0.03f && fabsf(fx - sx) + fabsf(fy - sy) + fabsf(fz - sz) < 0.01f;
      if (!steady) steadySince = 0; else if (!steadySince) steadySince = ms;
      if (steadySince && ms - steadySince > 200) {
        float k = learned < 1000 ? 0.02f : 0.002f;               // the first second at rest learns it fast
        bx += (gx - bx) * k; by += (gy - by) * k; bz += (gz - bz) * k; learned++;
      }
      const float rad = 0.0174533f;
      float wx = (gx - bx) * rad, wy = (gy - by) * rad, wz = (gz - bz) * rad;
      float nx = dx - (wy * dz - wz * dy) * dt, ny = dy - (wz * dx - wx * dz) * dt, nz = dz - (wx * dy - wy * dx) * dt;
      float trust = fabsf(mag - 1) < 0.1f ? 0.02f : 0.002f;    // at about 1000 samples a second: 50 ms, or 0.5 s mid-move
      nx += (x / mag - nx) * trust; ny += (y / mag - ny) * trust; nz += (z / mag - nz) * trust;
      float n = sqrtf(nx * nx + ny * ny + nz * nz); dx = nx / n; dy = ny / n; dz = nz / n;
      upX = dx; upY = dy; upZ = dz; linX = x - dx; linY = y - dy; linZ = z - dz;
      spin = sqrtf(wx * wx + wy * wy + wz * wz) / rad;
      float tilt = atan2f(dx, dy * REST_Y + dz * REST_Z) * 57.29578f, push = -(x - dx);
      tilt = tilt > LEVEL_DEG ? tilt - LEVEL_DEG : tilt < -LEVEL_DEG ? tilt + LEVEL_DEG : 0;
      float sacc = -ROLL_PX * push + ROLL_PX * ROLL_DOWNHILL * sinf(tilt * 0.01745329f) - ROLL_DRAG * sv - ROLL_HOME * sp;
      sv += sacc * dt; sp += sv * dt;
      if (sp > ROLL_MAX) { sp = ROLL_MAX; if (sv > 0) sv = 0; } else if (sp < -ROLL_MAX) { sp = -ROLL_MAX; if (sv < 0) sv = 0; }
      slide = sp;
      float base = push + sacc / ROLL_PX;                       // what its base does, in g, beyond rolling free
      const float w0 = 2 * 3.14159265f * SWAY_HZ;
      thv += (-w0 * w0 * (th + tilt + PUSH_DEG * base) - 2 * SWAY_DAMP * w0 * thv) * dt;
      th += thv * dt;
      if (th > LEAN_MAX) { th = LEAN_MAX; if (thv > 0) thv = 0; } else if (th < -LEAN_MAX) { th = -LEAN_MAX; if (thv < 0) thv = 0; }
      lean = th; leanRate = thv;
      // forward and back: toward you is (0, -REST_Z, REST_Y) in the sensor's axes
      float fwd = -dy * REST_Z + dz * REST_Y, tiltP = atan2f(fwd, dy * REST_Y + dz * REST_Z) * 57.29578f;
      tiltP = tiltP > LEVEL_DEG ? tiltP - LEVEL_DEG : tiltP < -LEVEL_DEG ? tiltP + LEVEL_DEG : 0;
      float pushP = -(y - dy) * REST_Z + (z - dz) * REST_Y;
      phv += (-w0 * w0 * (ph + tiltP + PUSH_DEG * pushP) - 2 * SWAY_DAMP * w0 * phv) * dt;
      ph += phv * dt;
      if (ph > LEAN_MAX) { ph = LEAN_MAX; if (phv > 0) phv = 0; } else if (ph < -LEAN_MAX) { ph = -LEAN_MAX; if (phv < 0) phv = 0; }
      pitch = ph; pitchRate = phv;
      // spun about the vertical: the turn along up, counterclockwise seen from above positive
      yawRate = (wx * dx + wy * dy + wz * dz) / rad;
      yhv += (-w0 * w0 * (yh + TURN_PER_DPS * yawRate) - 2 * SWAY_DAMP * w0 * yhv) * dt;
      yh += yhv * dt;
      if (yh > TURN_MAX) { yh = TURN_MAX; if (yhv > 0) yhv = 0; } else if (yh < -TURN_MAX) { yh = -TURN_MAX; if (yhv < 0) yhv = 0; }
      turn = yh; turnRate = yhv;
    }
    float linMag = sqrtf(linX * linX + linY * linY + linZ * linZ);
    bool stir = linMag > 0.05f || spin > 15;
    bool hard = linMag > 0.3f || spin > 200;
    if (hard) lastHard = ms;
    if (ms - lastHard > 330) {
      uint32_t lasted = shakeStart ? lastHard - shakeStart : 0;
      if (lasted >= 1000 && lasted < 3000 && !shakeSaid) { shakeSecs = lasted / 1000.f; shakePending = true; }
      shakeStart = 0;
    } else if (!shakeStart) shakeStart = ms;
    if (shakeStart && ms - shakeStart >= 3000 && !shakeSaid) { shakeSecs = 3; shakePending = true; shakeSaid = true; }
    if (shakePending) moveShook = true;
    float strength = fmaxf(linMag, spin / 300);
    if (strength > 0.1f) { lastMove = ms; if (!moveStart) { moveStart = ms; movePeak = 0; moveShook = false; moveSpin = 0; moveReal = false; } if (strength > movePeak) movePeak = strength; }
    // a jolt: the burst followed (and whether the cube stood still before it, and until when it stirred), then
    // classified once quiet
    if (strength > 0.1f) {
      if (!brStart) {
        brStart = ms; brPeak = 0; brTurn = 0; bux = dx; buy = dy; buz = dz;
        brSince = stirRun && ms - stirRun <= LEAD_MS ? restBefore : restSince;   // stirred only just now: its own rise
        brRest = !brSince || ms - brSince > 9999 ? 9999 : ms - brSince;
      }
      brLast = ms;
      if (linMag > brPeak) brPeak = linMag;
    }
    if (brStart) {
      brTurn += yawRate * dt;
      if (stir) brStir = ms;
      if (ms - brLast >= JOLT_QUIET_MS) {
        float dot = bux * dx + buy * dy + buz * dz, tilt = acosf(dot > 1 ? 1 : dot) * 57.29578f;
        uint32_t lasted = brLast - brStart, ring = brStir - brLast;
        uint8_t as = lasted >= KNOCK_MS || tilt > KNOCK_TILT || fabsf(brTurn) > KNOCK_TURN ? JOLT_MOVE : brPeak < tapG ? JOLT_IGNORED
                     : brRest < REST_MS ? JOLT_HANDLED : JOLT_TAP;
        if (as == JOLT_TAP) { knockPending = true; knockAt = tapAt = brStart; restSince = brSince; }   // still at rest
        else { moveReal = true; restSince = ms; }
        stirRun = 0; rax = dx; ray = dy; raz = dz;
        joltPending = true; joltPeak = brPeak; joltMs = lasted; joltTilt = tilt; joltTurn = brTurn; joltAs = as; joltRest = brRest; joltRing = ring;
        brStart = 0;
      }
    }
    if (moveStart) moveSpin += fabsf(yawRate) * dt;
    if (fabsf(yawRate) > 60) { spinSum += fabsf(yawRate) * dt; lastSpin = ms; }
    else if (spinSum > 0 && ms - lastSpin > 300) spinSum = fmaxf(0, spinSum - 60 * dt);
    if (spinSum >= 270 && ms - lastSpin > 600) { spunTurns = spinSum / 360; spunPending = true; spinSum = 0; }
    spinSoFar = spinSum;
    if (moveStart && ms - lastMove > 500) {
      // a move that turned it a twist's worth or more is the turn's (a twist or a spin), not a move of its own
      if (lastMove - moveStart >= 100 && !moveShook && moveSpin < TWIST_MIN && moveReal) { movedPeak = movePeak; movedPending = true; }
      moveStart = 0;
    }
    // a twist: open from the first sample turning faster than TWIST_DPS, summing the turn every sample (where it is
    // from the start, the farthest it went, and how far in all), closed once nothing has moved for TWIST_STILL_MS
    if (!twStart && fabsf(yawRate) > TWIST_DPS) { twStart = ms; twNet = twPeak = twAll = twFast = twMoved = 0; }
    if (twStart) {
      twNet += yawRate * dt; twAll += fabsf(yawRate) * dt;
      if (fabsf(twNet) > fabsf(twPeak)) twPeak = twNet;
      if (fabsf(yawRate) > twFast) twFast = fabsf(yawRate);
      if (linMag > twMoved) twMoved = linMag;
      if (stir) twStir = ms;
      bool cut = shakePending || spunPending;                    // a shake or a spin said: the turn was theirs
      if (cut || ms - twStir >= TWIST_STILL_MS) {
        float out = fabsf(twPeak);
        bool twist = !cut && out >= TWIST_MIN && out <= TWIST_MAX && fabsf(twNet) <= TWIST_BACK && twAll <= 2 * out + TWIST_SLACK;
        if (twist) { twistDeg = twPeak; twistPending = true; }
        if (out >= TURN_REPORT_MIN) {
          turnOut = twPeak; turnNet = twNet; turnAll = twAll; turnMs = twStir - twStart; turnPeak = twFast; turnMoved = twMoved;
          turnShook = shakePending; turnSpun = spunPending; turnTwist = twist; turnPending = true;
        }
        twStart = 0;
      }
    }
    if (ms - lastHard > 2000) shakeSaid = false;
    // at rest since restSince (0: since it started) while no jolt is open: up near where it settled, nothing stirring,
    // its body not balancing unless only knocks moved it since it settled
    if (!brStart) {
      bool poised = fabsf(lean) < POISE_DEG && fabsf(leanRate) < POISE_DPS && fabsf(slide) < POISE_PX && fabsf(pitch) < POISE_DEG &&
                    fabsf(pitchRate) < POISE_DPS && fabsf(turn) < POISE_TURN && fabsf(turnRate) < POISE_TURN_DPS;
      bool knocked = tapAt && (int32_t)(tapAt - restSince) >= 0;
      bool moved = rax * dx + ray * dy + raz * dz < REST_COS || (!poised && !knocked);
      if (stir || moved) {
        if (moved) stirRun = 0;
        else if (!stirRun || ms - restSince > LEAD_MS) { restBefore = restSince; stirRun = ms; }   // a new run of stirring
        restSince = ms; rax = dx; ray = dy; raz = dz;
      }
    }
    still = !brStart && (!restSince || ms - restSince >= REST_MS);
    struck = brStart && ms - brStart <= LEAD_MS && brRest >= REST_MS;
  }

 private:
  bool first = true;
  float dx = 0, dy = 0, dz = 1, bx = 0, by = 0, bz = 0;          // up, and the gyroscope's bias at rest
  float fx = 0, fy = 0, fz = 1, sx = 0, sy = 0, sz = 1;          // the accelerometer's direction, smoothed fast and slow
  uint32_t steadySince = 0, learned = 0;                          // at rest since, and how long the bias has been learned
  uint32_t moveStart = 0, lastMove = 0; float movePeak = 0; bool moveShook = false;
  float th = 0, thv = 0;                                          // the pendulum: its angle and how fast it turns
  float ph = 0, phv = 0;                                          // and the one forward and back
  float yh = 0, yhv = 0, yawRate = 0, moveSpin = 0, spinSum = 0;  // its turn, the spin, how far the cube turned
  uint32_t lastSpin = 0;
  uint32_t twStart = 0, twStir = 0; float twNet = 0, twPeak = 0, twAll = 0;   // a twist under way: since, last moved, how far
  float twFast = 0, twMoved = 0;                                  // and its fastest turn and strongest move
  uint32_t brStart = 0, brLast = 0; float brPeak = 0, brTurn = 0, bux = 0, buy = 0, buz = 1;   // a jolt: since, last over, peak, turn, up before
  bool moveReal = false;                                          // the move had a jolt that was no knock
  uint32_t brStir = 0, brSince = 0, brRest = 0;                   // the jolt's last stirring sample, and the rest before it
  uint32_t restSince = 0, tapAt = 0; float rax = 0, ray = 0, raz = 1;   // at rest since (0: from the start), the last knock, up then
  uint32_t stirRun = 0, restBefore = 0;                           // a run of stirring under way since, and the rest it ended
  float sp = 0, sv = 0;                                           // where its wheels are, and how fast they roll
  uint32_t lastHard = 0, shakeStart = 0; bool shakeSaid = false;
};

}  // namespace motion
