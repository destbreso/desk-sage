// The clock (sheet 25): the time made of the rain, drawn by the board itself as a glyph frame for glyphs.h with the
// art's own atlas, the way Sage's glyph engine (design/sage-glyphs.js) draws Sage made of glyphs: the rain falling
// behind, and every 8 px cell the time's picture lights a glyph of the rain, cream where the digits are and green where
// the colon is, forming out of the rain from the colon outward and falling apart into it. The cells come from
// clock_cells.h (tools/clock_cells.mjs reads them from design/sage-clock.js). The arithmetic is the engine's, in
// doubles and in the same order, so the board picks the glyphs and colours the design does. Plain C++ with no hardware:
// tools/clock_check.cpp builds it on the Mac (with fused multiply-add off), and emulator/clock.mjs is the same code.
// Part of Sage's art: see LICENSE-ART.md.
#pragma once
#include <math.h>
#include <stddef.h>
#include <stdint.h>
#include <string.h>
#include "clock_cells.h"
#include "glyphs.h"

namespace clockface {

using namespace clockcells;
constexpr int N = 30;                                  // the engine's grid: 30 by 30 cells of 8 px
constexpr int MAX_GLYPHS = N * 15 + N * N;             // the rain's longest columns, and every cell
constexpr size_t FRAME_BYTES = 2 + 7 * MAX_GLYPHS;     // a glyph frame's bytes after its length
constexpr int DASH = 10, NONE = -1;                    // a place's character: 0 to 9, "-", or nothing
enum Mode : uint8_t { FULL = 0, FORM = 1, DISSOLVE = 2 };

// ECMAScript's ToInt32, so the hash below wraps as it does in the design
inline int32_t toInt32(double d) {
  if (d > -2147483648.0 && d < 2147483648.0) return int32_t(d);
  d = fmod(trunc(d), 4294967296.0);
  if (d < 0) d += 4294967296.0;
  return int32_t(uint32_t(d));
}
// sage-glyphs.js's hash, in its own double arithmetic
inline double hash(double a, double b, double c = 0) {
  int32_t h = toInt32(a * 374761393.0 + b * 668265263.0 + c * 2147483647.0);
  int32_t m = toInt32(double(h ^ int32_t(uint32_t(h) >> 13)) * 1274126177.0);
  return double(uint32_t(m ^ int32_t(uint32_t(m) >> 16))) / 4294967296.0;
}
inline double jsRound(double x) { double f = floor(x); return x - f >= 0.5 ? f + 1 : f; }     // Math.round
inline double clamp01(double v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
inline double seg(double t, double a, double b) { return clamp01((t - a) / (b - a)); }
inline double ease(double u) { return u * u * (3 - 2 * u); }
inline double q(double v, double step) { return jsRound(v / step) * step; }

inline uint32_t fnv(const uint8_t* p, size_t n) { uint32_t h = 0x811c9dc5u; while (n--) { h ^= *p++; h *= 0x01000193u; } return h; }

struct Face {
  int16_t pick[RAIN];             // the atlas glyph drawn for each of the rain's characters
  int found = 0;                  // how many of the rain's characters the art holds; none, and there is no clock
  int key = -1;                   // what the cells below were read for: the look, the four places and the colon
  uint16_t sum[N * N][3];         // the time's picture: the sums of each cell's red, green and blue
  uint16_t lit[N * N]; int n = 0; // the cells the engine reads as lit (row by row), as cellsOf() keeps them
};

// Which atlas glyph is which of the rain's characters, by its record's print. A character the art lacks takes the
// next one it has, so what is drawn depends only on the art.
inline int learn(Face& f, const glyphs::Atlas& a) {
  int16_t own[RAIN];
  f.found = 0;
  for (int k = 0; k < RAIN; k++) own[k] = -1;
  for (int i = 0; i < a.n; i++) {
    const uint8_t* g = a.rec + glyphs::rd32(a.at + 4 * i);
    uint32_t h = fnv(g, 4 + uint32_t(g[3]) * ((g[2] + 1) / 2));
    for (int k = 0; k < RAIN; k++) if (PRINTS[k] && PRINTS[k] == h && own[k] < 0) { own[k] = int16_t(i); f.found++; }
  }
  for (int k = 0; k < RAIN; k++) {
    f.pick[k] = -1;
    for (int j = 0; j < RAIN && f.pick[k] < 0; j++) f.pick[k] = own[(k + j) % RAIN];
  }
  f.key = -1;
  return f.found;
}

// The time's picture in a look (0 a, 1 b, 2 c), read into cells: the places' cells added up, then the colon's, which
// shows alone where it covers a cell whole. Read again only when something in it changed.
inline void read(Face& f, int look, const int8_t chars[4], bool colon) {
  int key = look;
  for (int p = 0; p < PLACES; p++) key = key * 16 + (chars[p] + 1);
  key = key * 2 + (colon ? 1 : 0);
  if (key == f.key) return;
  f.key = key;
  memset(f.sum, 0, sizeof f.sum);
  auto add = [&](int from, int to) {
    for (int i = from; i < to; i++) {
      const uint16_t* e = CELLS[i];
      int c = e[0] & 0x7FFF;
      if (e[0] & 0x8000) f.sum[c][0] = f.sum[c][1] = f.sum[c][2] = 0;
      f.sum[c][0] += e[1]; f.sum[c][1] += e[2]; f.sum[c][2] += e[3];
    }
  };
  for (int p = 0; p < PLACES; p++) if (chars[p] >= 0) add(FIRST[look][p * CHARS + chars[p]], FIRST[look][p * CHARS + chars[p] + 1]);
  if (colon) add(FIRST[look][PLACES * CHARS], FIRST[look][PLACES * CHARS + 1]);
  f.n = 0;
  for (int c = 0; c < N * N; c++) {
    if (!f.sum[c][0] && !f.sum[c][1] && !f.sum[c][2]) continue;
    double R = f.sum[c][0] / 64.0, G = f.sum[c][1] / 64.0, B = f.sum[c][2] / 64.0;
    if (0.2126 * R + 0.7152 * G + 0.0722 * B >= 12) f.lit[f.n++] = uint16_t(c);
  }
}

// One frame of the clock into out (the bytes a glyph frame keeps after its length), as SageGlyphs.draw() draws Sage in
// mode `mode` with `reveal` and `rain`, its own time t, and the ink green (at night) or cream. The glyph's colour is
// folded against black as the bake folds it, and one that would draw black and see-through is left out, as there.
// Returns the length.
inline uint32_t frame(const Face& f, uint8_t* out, int mode, double reveal, double rain, bool greenInk, double t) {
  uint8_t* o = out;
  *o++ = 0; *o++ = 0;                                  // the background: black
  auto put = [&](double x, double y, int ch, double r, double g, double b, double a) {
    int gi = f.pick[ch];
    if (gi < 0) return;
    double rr = fmin(255, jsRound(r)), gg = fmin(255, jsRound(g)), bb = fmin(255, jsRound(b));
    double k = jsRound(clamp01(a) * 255) / 255;
    int r8 = int(floor(rr * k + 0.5)), g8 = int(floor(gg * k + 0.5)), b8 = int(floor(bb * k + 0.5));
    uint16_t col = uint16_t(((r8 >> 3) << 11) | ((g8 >> 2) << 5) | (b8 >> 3));
    if (col == 0 && k < 1) return;
    int16_t ix = int16_t(jsRound(x)), iy = int16_t(jsRound(y));
    *o++ = uint8_t(ix); *o++ = uint8_t(uint16_t(ix) >> 8); *o++ = uint8_t(iy); *o++ = uint8_t(uint16_t(iy) >> 8);
    *o++ = uint8_t(gi); *o++ = uint8_t(col); *o++ = uint8_t(col >> 8);
  };
  // the rain behind: columns falling at their own speed, a bright head and a fading trail
  if (rain > 0) for (int col = 0; col < N; col++) {
    if (hash(col, 7) > rain) continue;
    double speed = 0.35 + hash(col, 3) * 0.5;
    int len = 6 + int(floor(hash(col, 5) * 10)), head = toInt32(fmod(t * speed + hash(col, 11) * 60, 30 + len));
    for (int i = 0; i < len; i++) {
      int row = head - i;
      if (row < 0 || row >= N) continue;
      int ch = int(floor(hash(col, row, floor(t / 5)) * RAIN));
      if (i == 0) put(col * 8 + 4, row * 8 + 4, ch, 200, 255, 195, 0.55);
      else put(col * 8 + 4, row * 8 + 4, ch, 160, 226, 153, 0.3 * (1 - double(i) / len));
    }
  }
  // the time's cells, in the rain's glyphs
  for (int i = 0; i < f.n; i++) {
    int c = f.lit[i] % N, r = f.lit[i] / N;
    double R = f.sum[f.lit[i]][0] / 64.0, G = f.sum[f.lit[i]][1] / 64.0, B = f.sum[f.lit[i]][2] / 64.0;
    double L = 0.2126 * R + 0.7152 * G + 0.0722 * B;
    bool green = G > R * 1.25 && G > B * 1.1 && L > 70;
    double dx = c - N / 2, dy = r - N / 2, dist = sqrt(dx * dx + dy * dy) / (N * 0.7);
    double order = green ? 0.05 * hash(c, r, 1) : 0.12 + dist * 0.8 + 0.08 * hash(c, r, 2);
    double x = c * 8 + 4, y = r * 8 + 4, alpha = 1, flash = 0;
    if (mode == FORM) {
      double left = reveal * 1.1 - order;
      if (left < 0) continue;
      flash = fmax(0, 1 - left * 8);
    } else if (mode == DISSOLVE) {                     // a cell lets go in the reverse order and falls as rain
      double gone = (1 - reveal) * 1.1 - (1 - order);
      if (gone > 0) {
        y += gone * 240 * (0.6 + hash(c, r, 3)); alpha = fmax(0, 1 - gone * 2.2);
        if (alpha <= 0 || y > 240) continue;
      }
    }
    if (x < -8 || x > 248 || y < -8 || y > 248 || alpha <= 0.02) continue;
    int ch = int(floor(hash(c, r, floor((t + hash(c, r, 4) * 40) / 9)) * RAIN));
    double k = fmin(1, 0.35 + L / 230);
    if (flash > 0) put(x, y, ch, 235, 255, 230, alpha * (0.6 + 0.4 * flash));
    else if (green) put(x, y, ch, 196, 255, 190, alpha * fmin(1, 0.55 + L / 255));
    else if (greenInk) put(x, y, ch, 120 + 90 * k, 200 + 55 * k, 120 + 80 * k, alpha * (0.45 + 0.55 * k));
    else put(x, y, ch, R * 0.25 + 230 * k * 0.75, G * 0.25 + 226 * k * 0.75, B * 0.25 + 214 * k * 0.75, alpha);
  }
  return uint32_t(o - out);
}

}  // namespace clockface
