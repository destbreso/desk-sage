// Runs the firmware's motion (firmware/src/motion.h) on the Mac, for emulator/checks/motion_fidelity.mjs, which holds
// the emulator's emulator/motion.mjs to it.
// stdin, a sample a line:  <ms> <dt in s> <x> <y> <z> <gx> <gy> <gz>   (g and degrees a second, the sensor's axes)
// stdout, a line a sample: <ms> <upX> <upY> <upZ> <lean> <leanRate> <slide> <pitch> <pitchRate> <turn> <turnRate>
//                          <spinSoFar> <shaking> <calm> <what it reported this sample, or ->
// What it reports is cleared after each sample, as the board's loop clears it.
#include <cstdio>
#include "motion.h"

int main() {
  motion::Motion m;
  unsigned ms;
  float dt, x, y, z, gx, gy, gz;
  while (scanf("%u %f %f %f %f %f %f %f", &ms, &dt, &x, &y, &z, &gx, &gy, &gz) == 8) {
    m.step(x, y, z, gx, gy, gz, dt, ms);
    char said[64] = "-";
    if (m.shakePending) snprintf(said, sizeof said, "shake:%.1f", m.shakeSecs);
    else if (m.spunPending) snprintf(said, sizeof said, "spun:%.1f", m.spunTurns);
    else if (m.movedPending) snprintf(said, sizeof said, "moved:%.2f", m.movedPeak);
    else if (m.quarterPending) snprintf(said, sizeof said, "quarter:%.0f", m.quarterDeg);
    m.shakePending = m.spunPending = m.movedPending = m.quarterPending = false;
    printf("%u %.5f %.5f %.5f %.4f %.3f %.4f %.4f %.3f %.4f %.3f %.3f %d %d %s\n", ms, m.upX, m.upY, m.upZ, m.lean, m.leanRate,
           m.slide, m.pitch, m.pitchRate, m.turn, m.turnRate, m.spinSoFar, m.shaking ? 1 : 0, m.calm ? 1 : 0, said);
  }
  return 0;
}
