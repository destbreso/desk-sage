// The question a new program asks on the glass before the board takes it (POST /update/ask): a download sign, three
// rings for the three taps that say yes, each filled as its tap lands, and a bar draining over the time left; once the
// yes is given, the three rings filled and no bar. Drawn in the cream of the board's other screens, as instructions for
// vec.h. Integer arithmetic only, so the emulator (emulator/ask.mjs) builds the same bytes. Plain C++, built for the
// board and for the Mac (tools/ask_check.cpp).
#pragma once
#include <stdint.h>

namespace ask {

constexpr int STEPS = 120;                         // the bar's steps over the wait: a quarter of a second each over 30 s
constexpr int MAX = 256;                           // bytes the question takes, at most

struct Out {
  uint8_t* b; int n;
  void u8(int v) { b[n++] = uint8_t(v); }
  void s16(int32_t v) { v = v < -32768 ? -32768 : v > 32767 ? 32767 : v; b[n++] = uint8_t(v & 255); b[n++] = uint8_t((v >> 8) & 255); }
  void px(int v) { s16(v * 16); }                  // whole pixels, as vec.h's 1/16 px
  void rgba(int r, int g, int bl, int a) { u8(r); u8(g); u8(bl); u8(a); }
  void move(int x, int y) { u8(3); px(x); px(y); }
  void line(int x, int y) { u8(4); px(x); px(y); }
};

// taps: the taps of the run so far (0 to 3); left: the bar, 0 to STEPS; yes: the yes is given. The bytes written to buf.
inline int screen(uint8_t* buf, int taps, int left, bool yes) {
  Out o{buf, 0};
  if (taps < 0) taps = 0;
  if (taps > 3) taps = 3;
  if (left < 0) left = 0;
  if (left > STEPS) left = STEPS;
  o.u8(20); o.rgba(0, 0, 0, 255); o.u8(10); o.px(0); o.px(0); o.px(240); o.px(240);          // the glass, black
  o.u8(20); o.rgba(255, 241, 220, 255); o.u8(21); o.rgba(255, 241, 220, 255);
  o.u8(22); o.s16(4 * 16);                                                                    // the download sign
  o.u8(1); o.move(120, 36); o.line(120, 84); o.move(100, 66); o.line(120, 86); o.line(140, 66);
  o.move(94, 102); o.line(146, 102); o.u8(12);
  o.u8(22); o.s16(3 * 16);                                                                    // the three rings
  for (int i = 0; i < 3; i++) {
    o.u8(1); o.u8(7); o.px(78 + 42 * i); o.px(150); o.px(15); o.s16(-25736); o.s16(0); o.u8(0);
    o.u8(yes || i < taps ? 11 : 12);
  }
  if (!yes) {                                                                                 // the time left
    o.u8(22); o.s16(2 * 16);
    o.u8(1); o.u8(9); o.px(40); o.px(196); o.px(160); o.px(12); o.u8(12);
    if (left) { o.u8(10); o.px(43); o.px(199); o.s16(154 * 16 * left / STEPS); o.px(6); }
  }
  return o.n;
}

}  // namespace ask
