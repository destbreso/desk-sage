// Runs the firmware's motion (firmware/src/motion.h) on the Mac, for emulator/checks/motion_fidelity.mjs, which holds
// the emulator's emulator/motion.mjs to it.
// stdin, a sample a line:  <ms> <dt in s> <x> <y> <z> <gx> <gy> <gz>   (g and degrees a second, the sensor's axes)
// stdout, a line a sample: <ms> <upX> <upY> <upZ> <lean> <leanRate> <slide> <pitch> <pitchRate> <turn> <turnRate>
//                          <spinSoFar> <still> <struck> <what it reported this sample, joined by |, or ->
// What it reports is cleared after each sample, as the board's loop clears it.
#include <cstdio>
#include <cstring>
#include "motion.h"

int main() {
  motion::Motion m;
  unsigned ms;
  float dt, x, y, z, gx, gy, gz;
  while (scanf("%u %f %f %f %f %f %f %f", &ms, &dt, &x, &y, &z, &gx, &gy, &gz) == 8) {
    m.step(x, y, z, gx, gy, gz, dt, ms);
    char said[256] = "", one[96];
    auto add = [&](const char* s) { if (*said) strcat(said, "|"); strcat(said, s); };
    if (m.shakePending) { snprintf(one, sizeof one, "shake:%.1f", m.shakeSecs); add(one); }
    if (m.spunPending) { snprintf(one, sizeof one, "spun:%.1f", m.spunTurns); add(one); }
    if (m.movedPending) { snprintf(one, sizeof one, "moved:%.2f", m.movedPeak); add(one); }
    if (m.twistPending) { snprintf(one, sizeof one, "twist:%.0f", m.twistDeg); add(one); }
    if (m.turnPending) {
      snprintf(one, sizeof one, "turn:%.0f,%.0f,%.0f,%u,%.0f,%.2f,%d%d%d", m.turnOut, m.turnNet, m.turnAll, (unsigned)m.turnMs, m.turnPeak, m.turnMoved,
               m.turnShook, m.turnSpun, m.turnTwist);
      add(one);
    }
    if (m.joltPending) {
      snprintf(one, sizeof one, "jolt:%.2f,%u,%.0f,%.0f,%u,%u,%d", m.joltPeak, (unsigned)m.joltMs, m.joltTilt, m.joltTurn, (unsigned)m.joltRest,
               (unsigned)m.joltRing, m.joltAs);
      add(one);
    }
    if (m.knockPending) { snprintf(one, sizeof one, "knock:%u", (unsigned)m.knockAt); add(one); }
    if (!*said) strcpy(said, "-");
    m.shakePending = m.spunPending = m.movedPending = m.twistPending = m.turnPending = m.joltPending = m.knockPending = false;
    printf("%u %.5f %.5f %.5f %.4f %.3f %.4f %.4f %.3f %.4f %.3f %.3f %d %d %s\n", ms, m.upX, m.upY, m.upZ, m.lean, m.leanRate,
           m.slide, m.pitch, m.pitchRate, m.turn, m.turnRate, m.spinSoFar, m.still ? 1 : 0, m.struck ? 1 : 0, said);
  }
  return 0;
}
