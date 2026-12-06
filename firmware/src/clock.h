// The clock (sheet 25): the time made of the rain, drawn by the board itself as a glyph frame for glyphs.h with the
// art's own atlas, the way Sage's glyph engine (design/sage-glyphs.js) draws Sage made of glyphs: the rain falling
// behind, and every 8 px cell the time's picture lights a glyph of the rain, cream where the digits are and green where
// the colon is, forming out of the rain from the colon outward and falling apart into it. The cells come from
// clock_cells.h (tools/clock_cells.mjs reads them from design/sage-clock.js). The arithmetic is the engine's, in
// doubles and in the same order, so the board picks the glyphs and colours the design does. Plain C++ with no hardware:
// tools/clock_check.cpp builds it on the Mac (with fused multiply-add off), and emulator/clock.mjs is the same code.
// When the time changes, only the places that change move, made of the same glyphs (sheet 27): as particles flying on
// arcs, as rain, or decoded row by row; the arcs are 4k(1 - k) where the sheet drew sin(pi k), the same arch with no
// sine, whose last bit differs between libraries.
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
constexpr int MAX_GLYPHS = N * 15 + 3 * N * N;         // the rain's longest columns, every cell, and the cells moving
constexpr size_t FRAME_BYTES = 2 + 7 * MAX_GLYPHS;     // a glyph frame's bytes after its length
constexpr int DASH = 10, NONE = -1;                    // a place's character: 0 to 9, "-", or nothing
enum Mode : uint8_t { FULL = 0, FORM = 1, DISSOLVE = 2 };
// how the time changes (sheet 27): particles, rain, decode; on the hour particles at their biggest, from the colon out;
// at night the rain, slower and softer
enum Way : int8_t { PARTICLES = 0, RAIN_FALL = 1, DECODE = 2, HOUR = 3, NIGHT_RAIN = 4 };
constexpr int CHANGE_TICKS = 20, CHANGE_SLOW_TICKS = 28;   // 0.83 s, and the hour's and the night's 1.17 s
inline int changeTicks(int way) { return way >= HOUR ? CHANGE_SLOW_TICKS : CHANGE_TICKS; }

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

// A change of the time under way: the places that move, and their cells alone in the old time and the new, as the
// engine reads them (row by row)
struct Change {
  int way = -1;
  uint16_t sum[N * N][3];         // scratch, for reading the places
  uint16_t from[N * N], to[N * N]; int nFrom = 0, nTo = 0;
};
inline int litPlaces(Change& c, int look, const int8_t chars[4], const bool moves[4], uint16_t* list) {
  memset(c.sum, 0, sizeof c.sum);
  for (int p = 0; p < PLACES; p++) if (moves[p] && chars[p] >= 0)
    for (int i = FIRST[look][p * CHARS + chars[p]]; i < FIRST[look][p * CHARS + chars[p] + 1]; i++) {
      int k = CELLS[i][0] & 0x7FFF;
      c.sum[k][0] += CELLS[i][1]; c.sum[k][1] += CELLS[i][2]; c.sum[k][2] += CELLS[i][3];
    }
  int n = 0;
  for (int k = 0; k < N * N; k++) {
    if (!c.sum[k][0] && !c.sum[k][1] && !c.sum[k][2]) continue;
    double R = c.sum[k][0] / 64.0, G = c.sum[k][1] / 64.0, B = c.sum[k][2] / 64.0;
    if (0.2126 * R + 0.7152 * G + 0.0722 * B >= 12) list[n++] = uint16_t(k);
  }
  return n;
}
// The time going from `from` to `to` in a way: still gets the places that stay (the moving ones set to nothing: they
// are not in the picture while they move), and c the moving places' cells. False if nothing changes.
inline bool prepare(Change& c, int look, int way, const int8_t from[4], const int8_t to[4], int8_t still[4]) {
  bool moves[4], any = false;
  for (int p = 0; p < PLACES; p++) { moves[p] = from[p] != to[p]; still[p] = moves[p] ? NONE : to[p]; any = any || moves[p]; }
  c.way = any ? way : -1;
  c.nFrom = litPlaces(c, look, from, moves, c.from);
  c.nTo = litPlaces(c, look, to, moves, c.to);
  if (!c.nFrom || !c.nTo) { if (c.way == PARTICLES || c.way == HOUR) c.way = RAIN_FALL; }   // nothing to fly from, or to
  return any;
}

// One frame of the clock into out (the bytes a glyph frame keeps after its length), as SageGlyphs.draw() draws Sage in
// mode `mode` with `reveal` and `rain`, its own time t, and the ink green (at night) or cream. The glyph's colour is
// folded against black as the bake folds it, and one that would draw black and see-through is left out, as there.
// Returns the length.
inline uint32_t frame(const Face& f, uint8_t* out, int mode, double reveal, double rain, bool greenInk, double t, const Change* change = nullptr, double u = 0) {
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
  // the places that change, moving (sheet 27): u from 0 to 1 over the change
  if (change && change->way >= 0) {
    const Change& c = *change;
    bool soft = c.way == NIGHT_RAIN;
    auto glyph = [&](double a, double b, double T) { return int(floor(hash(a, b, floor(T / 3)) * RAIN)); };
    auto move = [&](double x, double y, int ch, double a, double fl) {
      if (y > 248) return;
      double k = soft ? 0.6 : 1;                       // at night, softer and in the green ink
      if (fl > 0) put(x, y, ch, 235, 255, 230, a * (0.6 + 0.4 * fl) * k);
      else if (soft) put(x, y, ch, 210, 255, 200, a * k);
      else put(x, y, ch, 232, 228, 216, a);
    };
    if (c.way == PARTICLES || c.way == HOUR) {
      // every glyph of the old places flies to a cell of the new ones, on an arc, a little after its neighbours; on the
      // hour higher and wider, those nearest the colon first
      bool big = c.way == HOUR;
      int n = c.nFrom > c.nTo ? c.nFrom : c.nTo;
      for (int i = 0; i < n; i++) {
        int s = c.from[(i * c.nFrom) / n], e = c.to[(i * c.nTo) / n];
        double x0 = s % N * 8 + 4, y0 = s / N * 8 + 4, x1 = e % N * 8 + 4, y1 = e / N * 8 + 4;
        double d = big ? 0.3 * fmin(1, sqrt((x0 - 120) * (x0 - 120) + (y0 - 120) * (y0 - 120)) / 170) : 0.25 * hash(i, 7);
        double kk = ease(clamp01((u - d) / (big ? 0.7 : 0.75))), arch = 4 * kk * (1 - kk), size = big ? 2 : 1;
        double x = x0 + (x1 - x0) * kk + arch * (hash(i, 9) - 0.5) * 40 * size, y = y0 + (y1 - y0) * kk - arch * (18 + 30 * hash(i, 8)) * size;
        move(x, y, glyph(i, 0, t), 1, kk > 0.92 ? (1 - kk) * 12 : 0);
      }
    } else if (c.way == RAIN_FALL || c.way == NIGHT_RAIN) {
      // the old places fall apart as rain, the new ones form out of it
      for (int i = 0; i < c.nFrom; i++) {
        int cc = c.from[i] % N, r = c.from[i] / N;
        double g0 = fmax(0, u * 1.6 - 0.2 * hash(cc, r, 3));
        if (g0 < 1) move(cc * 8 + 4, r * 8 + 4 + g0 * g0 * 200, glyph(cc, r, t), 1 - g0, 0);
      }
      for (int i = 0; i < c.nTo; i++) {
        int cc = c.to[i] % N, r = c.to[i] / N;
        double f0 = (u - 0.45) * 2 - 0.3 * hash(cc, r, 4);
        if (f0 > 0) move(cc * 8 + 4, r * 8 + 4, glyph(cc, r, t), 1, fmax(0, 1 - f0 * 4));
      }
    } else {
      // both places' cells scramble; row by row from the top the old go out and the new settle
      uint8_t inFrom[N * N / 8 + 1] = {}, inTo[N * N / 8 + 1] = {};
      for (int i = 0; i < c.nFrom; i++) inFrom[c.from[i] >> 3] |= uint8_t(1 << (c.from[i] & 7));
      for (int i = 0; i < c.nTo; i++) inTo[c.to[i] >> 3] |= uint8_t(1 << (c.to[i] & 7));
      double row = u * 34 - 2;
      auto cell = [&](int k, bool was, bool will) {
        int cc = k % N, r = k / N;
        bool settled = r < row - 1, near = fabs(r - row) < 1.2;
        double a = settled ? (will ? 1 : 0) : was || will ? 0.75 : 0;
        if (a > 0) move(cc * 8 + 4, r * 8 + 4, glyph(cc, r, settled ? 0 : t * 3), a, near ? 1 : settled ? 0 : 0.25);
      };
      for (int i = 0; i < c.nFrom; i++) cell(c.from[i], true, inTo[c.from[i] >> 3] >> (c.from[i] & 7) & 1);
      for (int i = 0; i < c.nTo; i++) if (!(inFrom[c.to[i] >> 3] >> (c.to[i] & 7) & 1)) cell(c.to[i], false, true);
    }
  }
  return uint32_t(o - out);
}

}  // namespace clockface
