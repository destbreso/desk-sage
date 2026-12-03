// A small canvas-style renderer: paths, fills, round strokes, dashes, clipping and alpha, drawn
// with smooth edges into a 240x240 RGB565 picture. It plays the instruction lists that
// tools/export_frames.py records from design/sage.html (the format is in that file's encode()).
// Plain C++ with no Arduino dependencies, so the same file builds for the board and for the Mac
// (tools/vec_check.cpp, which the exporter uses to check every frame against the browser's picture).
// Define VEC_SWAPPED before including it to store pixels byte-swapped, as the display wants them.
// A shape's edges are gathered first and then added up a band of rows at a time (Canvas::band), so the coverage
// buffer fits in fast memory; each edge carries on from the row it reached, so every cell gets the same sums, in
// the same order, as with a buffer the size of the picture. A shape with more edges than are kept has them made
// again for every band, which is slower and draws the same. A canvas can be given only some of the rows (rowLo to
// rowHi), so two canvases on two cores draw one picture between them, sharing its pixels and clip masks by rows.
#pragma once
#include <math.h>
#include <stdint.h>
#include <string.h>

namespace vec {

constexpr int W = 240, H = 240, STRIDE = W + 2;
constexpr int MAX_PTS = 1024, MAX_SUBS = 256, MAX_STATES = 12, MAX_CLIPS = 3, MAX_DASH = 8;
constexpr int MAX_EDGES = 4096;                       // kept for one shape (the most any frame has needed is 960)
constexpr int MARK_WORDS = 8, TURNS = 16;             // MARK_WORDS*32 >= STRIDE
constexpr float TOL = 0.15f, PI_F = 3.14159265f;     // TOL: how far a flattened curve may stray, in pixels

struct Pt { float x, y; };
struct Sub { uint16_t start, n; bool closed; };
struct Edge { float x, dxdy, y0, y1; uint8_t row, end; int8_t dir; };   // row: the next one to add; end: past its last
struct Box { int x0, x1, y0, y1; };                  // pixels, inclusive
struct Turn { uint32_t a0, sweep; int n; float c[97], s[97]; };   // an arc's cosines and sines, by its start and sweep's bits
struct State {
  float a = 1, b = 0, c = 0, d = 1, e = 0, f = 0;     // x' = a*x + c*y + e,  y' = b*x + d*y + f
  uint8_t fill[4] = {0, 0, 0, 255}, stroke[4] = {0, 0, 0, 255};
  float lineWidth = 1, dash[MAX_DASH], dashOff = 0;
  uint8_t alpha = 255, nDash = 0;
  int8_t clip = -1;
  bool ownClip = false;                // the clip mask was made since the last save, so it can be cut into in place
  bool own = true;                     // the frame's own transform is still the identity (only the canvas's base applies)
};

struct Canvas {
  uint16_t* fb = nullptr;              // W*H pixels, RGB565 in native byte order
  int band = H;                        // rows of coverage acc holds; a taller shape is added up a band at a time
  int rowLo = 0, rowHi = H;            // the rows it draws, and the only rows of a clip mask it writes or reads
  float base[6] = {1, 0, 0, 1, 0, 0};  // a transform under every frame's own (a, b, c, d, e, f as in State): the board
                                       // leans Sage by it; the background stays square to the screen
  float* acc = nullptr;                // STRIDE*(band+1) cells of signed coverage, kept zeroed between shapes
  Edge* edges = nullptr;               // MAX_EDGES
  uint32_t* marks = nullptr;           // MARK_WORDS per row of acc: the cells something was added to, zeroed between shapes
  Turn* turns = nullptr;               // TURNS, or none: the arcs drawn last, so a repeated one skips its cosines and sines
  uint8_t* clips[MAX_CLIPS] = {};      // W*H each
  void (*recolour)(uint8_t* rgba) = nullptr;   // called on every colour as it is set (the board swaps in his body colour)
  bool overflow = false;               // the last frame needed more points, saves or clips than there is room for
  bool anchored = false;               // the last frame marked where the antenna's ball is (instruction 28), at
  int16_t anchorX = 0, anchorY = 0, anchorR = 0;   // these, in 1/16 px of the screen (not through the transform)

  // ---- one frame ----
  bool leaning() const { return base[0] != 1 || base[1] != 0 || base[2] != 0 || base[3] != 1 || base[4] != 0 || base[5] != 0; }
  void play(const uint8_t* p, uint32_t len) {
    st = State(); sp = 0; clipTop = 0; overflow = false; anchored = false; beginPath();
    bool lean = leaning();
    if (lean) { st.a = base[0]; st.b = base[1]; st.c = base[2]; st.d = base[3]; st.e = base[4]; st.f = base[5]; }
    const uint8_t* end = p + len;
    auto s16 = [&]() { int16_t v = int16_t(p[0] | (p[1] << 8)); p += 2; return v; };
    auto u16 = [&]() { uint16_t v = uint16_t(p[0] | (p[1] << 8)); p += 2; return v; };
    auto px = [&]() { return s16() / 16.f; };
    auto ang = [&]() { return s16() / 4096.f; };
    while (p < end) {
      switch (*p++) {
        case 1: beginPath(); break;
        case 2: closePath(); break;
        case 3: { float x = px(), y = px(); moveTo(tx(x, y)); break; }
        case 4: { float x = px(), y = px(); lineTo(tx(x, y)); break; }
        case 5: { float x1 = px(), y1 = px(), x = px(), y = px(); quadTo(tx(x1, y1), tx(x, y)); break; }
        case 6: { float x1 = px(), y1 = px(), x2 = px(), y2 = px(), x = px(), y = px(); cubicTo(tx(x1, y1), tx(x2, y2), tx(x, y)); break; }
        case 7: { float x = px(), y = px(), r = px(), a0 = ang(), a1 = ang(); bool ccw = *p++; arc(x, y, r, r, 0, a0, a1, ccw); break; }
        case 8: { float x = px(), y = px(), rx = px(), ry = px(), rot = ang(), a0 = ang(), a1 = ang(); bool ccw = *p++; arc(x, y, rx, ry, rot, a0, a1, ccw); break; }
        case 9: { float x = px(), y = px(), w = px(), h = px(); rect(x, y, w, h); break; }
        case 10: { float x = px(), y = px(), w = px(), h = px(); fillRect(x, y, w, h); break; }
        case 11: fill(); break;
        case 12: stroke(); break;
        case 13: clip(); break;
        case 14: if (sp < MAX_STATES) { stack[sp++] = st; st.ownClip = false; } else overflow = true; break;
        case 15: if (sp > 0) { st = stack[--sp]; clipTop = st.clip + 1; } break;
        case 16: { float x = px(), y = px(); st.e += st.a * x + st.c * y; st.f += st.b * x + st.d * y; st.own = false; break; }
        case 17: { float t = ang(), cs = cosf(t), sn = sinf(t), a = st.a, b = st.b;
                   st.a = a * cs + st.c * sn; st.b = b * cs + st.d * sn; st.c = st.c * cs - a * sn; st.d = st.d * cs - b * sn; st.own = false; break; }
        case 18: { float sx = s16() / 256.f, sy = s16() / 256.f; st.a *= sx; st.b *= sx; st.c *= sy; st.d *= sy; st.own = false; break; }
        case 19: { st.a = s16() / 256.f; st.b = s16() / 256.f; st.c = s16() / 256.f; st.d = s16() / 256.f; st.e = px(); st.f = px(); st.own = false;
                   if (lean) {                         // the frame's transform, under the base
                     float a = st.a, b = st.b, c = st.c, d = st.d, e = st.e, f = st.f;
                     st.a = base[0] * a + base[2] * b; st.b = base[1] * a + base[3] * b;
                     st.c = base[0] * c + base[2] * d; st.d = base[1] * c + base[3] * d;
                     st.e = base[0] * e + base[2] * f + base[4]; st.f = base[1] * e + base[3] * f + base[5];
                   }
                   break; }
        case 20: memcpy(st.fill, p, 4); p += 4; if (recolour) recolour(st.fill); break;
        case 21: memcpy(st.stroke, p, 4); p += 4; if (recolour) recolour(st.stroke); break;
        case 22: st.lineWidth = u16() / 16.f; break;
        case 23: st.alpha = *p++; break;
        case 24: { int n = *p++; st.nDash = 0; for (int i = 0; i < n; i++) { float v = u16() / 16.f; if (i < MAX_DASH) st.dash[st.nDash++] = v; } break; }
        case 25: { float x = px(), y = px(), w = px(), h = px(), r = px(); roundRect(x, y, w, h, r); break; }
        case 26: st.dashOff = px(); break;
        case 27: clip(true); break;
        case 28: if (end - p < 6) { overflow = true; return; }      // a mark, not a drawing: the board draws over it (antenna.h)
                 anchorX = s16(); anchorY = s16(); anchorR = s16(); anchored = true;
                 if (lean) {                           // where the ball is once leaned
                   float x = anchorX / 16.f, y = anchorY / 16.f;
                   anchorX = int16_t(lroundf((base[0] * x + base[2] * y + base[4]) * 16));
                   anchorY = int16_t(lroundf((base[1] * x + base[3] * y + base[5]) * 16));
                   anchorR = int16_t(lroundf(anchorR * sqrtf(fabsf(base[0] * base[3] - base[1] * base[2]))));
                 }
                 break;
        default: overflow = true; return;                 // unknown instruction: stop rather than misread the rest
      }
    }
  }

 private:
  State st, stack[MAX_STATES];
  int sp = 0, clipTop = 0;
  Pt pts[MAX_PTS]; Sub subs[MAX_SUBS];
  int nPts = 0, nSubs = 0, nEdges = 0, seen = 0;
  bool direct = false; int bandTop = 0, bandBot = 0;   // edges added straight into this band, not kept
  bool measuring = false; int farX = -1;               // edges only measured, for how far right the shape reaches
  struct Rest { int y, from; float s; } rest[H]; int nRest = 0;
  bool open = false, pending = false; Pt pendingAt{0, 0};
  int minX, maxX, minY, maxY, nextTurn = 0;
  float exMin, exMax;                  // how far the path's edges reach across
  Box boxes[MAX_CLIPS];                // where each clip mask can be other than 0: it is never read outside it
  float cs[4][25], sn[4][25]; bool made[4] = {};       // a disc's corners, by its size
  Pt tmp[MAX_PTS], piece[MAX_PTS + 4];                // a stroke's points, and a dash's

  Pt tx(float x, float y) const { return {st.a * x + st.c * y + st.e, st.b * x + st.d * y + st.f}; }
  float scale() const { return sqrtf(fabsf(st.a * st.d - st.b * st.c)); }

  // ---- building the path (points are stored in screen space) ----
  void beginPath() { nPts = nSubs = 0; open = pending = false; }
  void newSub(Pt p) { if (nSubs >= MAX_SUBS || nPts >= MAX_PTS) { open = false; overflow = true; return; } subs[nSubs++] = {uint16_t(nPts), 1, false}; pts[nPts++] = p; open = true; pending = false; }
  void push(Pt p) { if (nPts < MAX_PTS) { pts[nPts++] = p; subs[nSubs - 1].n++; } else overflow = true; }
  void moveTo(Pt p) { newSub(p); }
  void lineTo(Pt p) {
    if (!open) { if (pending) newSub(pendingAt); else { newSub(p); return; } if (!open) return; }
    push(p);
  }
  Pt cur() const { return pts[nPts - 1]; }
  void closePath() { if (!open || !nSubs) return; Sub& s = subs[nSubs - 1]; s.closed = true; pendingAt = pts[s.start]; pending = true; open = false; }
  void quadTo(Pt c, Pt p) {
    if (!open) lineTo(c); if (!open) return;
    Pt p0 = cur(); float dx = p0.x - 2 * c.x + p.x, dy = p0.y - 2 * c.y + p.y;
    int n = steps(sqrtf(sqrtf(dx * dx + dy * dy) / (4 * TOL)));
    for (int i = 1; i <= n; i++) { float t = float(i) / n, u = 1 - t; push({u * u * p0.x + 2 * u * t * c.x + t * t * p.x, u * u * p0.y + 2 * u * t * c.y + t * t * p.y}); }
  }
  void cubicTo(Pt c1, Pt c2, Pt p) {
    if (!open) lineTo(c1); if (!open) return;
    Pt p0 = cur();
    float ax = p0.x - 2 * c1.x + c2.x, ay = p0.y - 2 * c1.y + c2.y, bx = c1.x - 2 * c2.x + p.x, by = c1.y - 2 * c2.y + p.y;
    int n = steps(sqrtf(0.75f * sqrtf(fmaxf(ax * ax + ay * ay, bx * bx + by * by)) / TOL));
    for (int i = 1; i <= n; i++) {
      float t = float(i) / n, u = 1 - t, w0 = u * u * u, w1 = 3 * u * u * t, w2 = 3 * u * t * t, w3 = t * t * t;
      push({w0 * p0.x + w1 * c1.x + w2 * c2.x + w3 * p.x, w0 * p0.y + w1 * c1.y + w2 * c2.y + w3 * p.y});
    }
  }
  static int steps(float n) { return n < 1 ? 1 : n > 40 ? 40 : int(ceilf(n)); }
  void arc(float cx, float cy, float rx, float ry, float rot, float a0, float a1, bool ccw) {
    float sweep = a1 - a0, two = 2 * PI_F;
    if (!ccw) { if (sweep >= two) sweep = two; else if (sweep < 0) sweep = fmodf(sweep, two) + two; }       // as the canvas has it
    else { if (sweep <= -two) sweep = -two; else if (sweep > 0) sweep = fmodf(sweep, two) - two; }
    float r = fmaxf(rx, ry) * scale();
    int n = r <= TOL * 1.5f ? 3 : int(ceilf(fabsf(sweep) / (2 * acosf(1 - TOL / r))));
    n = n < 2 ? 2 : n > 96 ? 96 : n;
    float cr = cosf(rot), sr = sinf(rot);
    if (!turns) {
      for (int i = 0; i <= n; i++) {
        float t = a0 + sweep * i / n, ux = rx * cosf(t), uy = ry * sinf(t);
        lineTo(tx(cx + ux * cr - uy * sr, cy + ux * sr + uy * cr));     // the first point joins on from wherever the path was
      }
      return;
    }
    uint32_t ka, ks; memcpy(&ka, &a0, 4); memcpy(&ks, &sweep, 4);
    Turn* tn = nullptr;
    for (int k = 0; k < TURNS && !tn; k++) if (turns[k].n == n && turns[k].a0 == ka && turns[k].sweep == ks) tn = turns + k;
    if (!tn) {
      tn = turns + nextTurn; nextTurn = (nextTurn + 1) % TURNS;
      tn->a0 = ka; tn->sweep = ks; tn->n = n;
      for (int i = 0; i <= n; i++) { float t = a0 + sweep * i / n; tn->c[i] = cosf(t); tn->s[i] = sinf(t); }
    }
    for (int i = 0; i <= n; i++) {
      float ux = rx * tn->c[i], uy = ry * tn->s[i];
      lineTo(tx(cx + ux * cr - uy * sr, cy + ux * sr + uy * cr));
    }
  }
  void rect(float x, float y, float w, float h) { moveTo(tx(x, y)); lineTo(tx(x + w, y)); lineTo(tx(x + w, y + h)); lineTo(tx(x, y + h)); closePath(); }
  void roundRect(float x, float y, float w, float h, float r) {
    r = fminf(r, fminf(fabsf(w), fabsf(h)) / 2);
    moveTo(tx(x + r, y)); arc(x + w - r, y + r, r, r, 0, -PI_F / 2, 0, false); arc(x + w - r, y + h - r, r, r, 0, 0, PI_F / 2, false);
    arc(x + r, y + h - r, r, r, 0, PI_F / 2, PI_F, false); arc(x + r, y + r, r, r, 0, PI_F, 1.5f * PI_F, false); closePath();
  }

  // ---- coverage: every edge adds its signed area into acc; a running sum along each row then gives
  // how much of each pixel is inside (the method fonts are commonly drawn with) ----
  void resetBounds() { minY = H; maxY = -1; nEdges = seen = 0; exMin = 1e9f; exMax = -1e9f; }
  template <class G> void trace(G gen) { resetBounds(); gen(); }   // the shape's edges and how far they reach
  void edge(Pt p0, Pt p1) {
    if (!(p0.y == p0.y && p1.y == p1.y && p0.x == p0.x && p1.x == p1.x) || p0.y == p1.y) return;
    float dir = 1; if (p0.y > p1.y) { Pt t = p0; p0 = p1; p1 = t; dir = -1; }
    if (p1.y <= 0 || p0.y >= H) return;
    float dxdy = (p1.x - p0.x) / (p1.y - p0.y), x = p0.x;
    int y0 = 0; if (p0.y < 0) x -= p0.y * dxdy; else y0 = int(p0.y);
    int y1 = p1.y >= H ? H : int(ceilf(p1.y));
    Edge e{x, dxdy, p0.y, p1.y, uint8_t(y0), uint8_t(y1), int8_t(dir)};
    if (direct) { if (e.end > bandTop && e.row < bandBot) { skip(e, bandTop); walk(e, bandTop, bandBot); } return; }
    if (measuring) { measure(e); return; }
    if (y0 < minY) minY = y0; if (y1 - 1 > maxY) maxY = y1 - 1;
    if (p0.x < exMin) exMin = p0.x; if (p1.x < exMin) exMin = p1.x;
    if (p0.x > exMax) exMax = p0.x; if (p1.x > exMax) exMax = p1.x;
    if (seen++ < MAX_EDGES) edges[nEdges++] = e;
  }
  // Carries an edge down to row to without adding anything, by the same sums walk() makes.
  void skip(Edge& e, int to) {
    float x = e.x, dxdy = e.dxdy;
    int end = e.end < to ? e.end : to;
    for (int y = e.row; y < end; y++) {
      float yb = float(y + 1), yt = float(y);
      float dy = (yb < e.y1 ? yb : e.y1) - (yt > e.y0 ? yt : e.y0), xn = fmaf(dxdy, dy, x);
      x = xn;
    }
    if (end > e.row) { e.x = x; e.row = uint8_t(end); }
  }
  // The farthest cell right an edge adds to, over all its rows, as walk() would find it.
  void measure(Edge e) {
    float x = e.x, dxdy = e.dxdy;
    for (int y = e.row; y < e.end; y++) {
      float yb = float(y + 1), yt = float(y);
      float dy = (yb < e.y1 ? yb : e.y1) - (yt > e.y0 ? yt : e.y0), xn = fmaf(dxdy, dy, x);
      float xa = x < xn ? x : xn, xb = x < xn ? xn : x;
      xa = xa < 0 ? 0 : xa > W ? W : xa; xb = xb < 0 ? 0 : xb > W ? W : xb;
      int ia = int(xa), ib = int(xb);
      if (float(ib) < xb) ib++;
      int far = ib <= ia + 1 ? ia + 1 : ib;
      if (far > farX) farX = far;
      x = xn;
    }
  }
  // The box the path can cover: two pixels wider than its edges reach on each side, for rounding.
  Box pathBox() const {
    float a = exMin < 0 ? 0 : exMin > W ? W : exMin, b = exMax < 0 ? 0 : exMax > W ? W : exMax;
    int x0 = int(a) - 2, x1 = int(b) + 3;
    return {x0 < 0 ? 0 : x0, x1 > W - 1 ? W - 1 : x1, minY, maxY};
  }
  static Box meet(Box a, Box b) { return {a.x0 > b.x0 ? a.x0 : b.x0, a.x1 < b.x1 ? a.x1 : b.x1, a.y0 > b.y0 ? a.y0 : b.y0, a.y1 < b.y1 ? a.y1 : b.y1}; }
  Box rowsBox() const { return {0, W - 1, rowLo, rowHi - 1}; }
  Box clipBox() const { return st.clip >= 0 ? boxes[st.clip] : rowsBox(); }
  // Adds an edge's rows from where it stopped up to the band's end (the band starting at row top).
  // Its x moves by a fused multiply-add, written out: left to the compiler, the same sum was fused in one function
  // and not in another, and walk(), skip() and measure() must reach the same x. The board does it in one instruction.
  void walk(Edge& e, int top, int bot) {
    float x = e.x, dxdy = e.dxdy, dir = e.dir;
    int end = e.end < bot ? e.end : bot;
    for (int y = e.row; y < end; y++) {
      float* row = acc + (y - top) * STRIDE;
      // min, max, floor and ceil written out: they are library calls on the board, and with no NaN here and
      // xa, xb in [0, W] these give the same values
      float yb = float(y + 1), yt = float(y);
      float dy = (yb < e.y1 ? yb : e.y1) - (yt > e.y0 ? yt : e.y0), xn = fmaf(dxdy, dy, x), d = dy * dir;
      float xa = x < xn ? x : xn, xb = x < xn ? xn : x;
      xa = xa < 0 ? 0 : xa > W ? W : xa; xb = xb < 0 ? 0 : xb > W ? W : xb;
      int ia = int(xa), ib = int(xb); float xaf = float(ia);
      if (float(ib) < xb) ib++;
      if (ia < minX) minX = ia;
      uint32_t* mk = marks + (y - top) * MARK_WORDS;
      if (ib <= ia + 1) {
        float m = 0.5f * (xa + xb) - xaf;
        row[ia] += d - d * m; row[ia + 1] += d * m;
        mark(mk, ia, ia + 1);
        if (ia + 1 > maxX) maxX = ia + 1;
      } else {
        mark(mk, ia, ib);
        float s = 1 / (xb - xa), fa = xa - xaf, a0 = 0.5f * s * (1 - fa) * (1 - fa), fb1 = xb - ib + 1, am = 0.5f * s * fb1 * fb1;
        row[ia] += d * a0;
        if (ib == ia + 2) row[ia + 1] += d * (1 - a0 - am);
        else {
          float a1 = s * (1.5f - fa);
          row[ia + 1] += d * (a1 - a0);
          for (int xi = ia + 2; xi < ib - 1; xi++) row[xi] += d * s;
          row[ib - 1] += d * (1 - (a1 + (ib - ia - 3) * s) - am);
        }
        row[ib] += d * am;
        if (ib > maxX) maxX = ib;
      }
      x = xn;
    }
    if (end > e.row) { e.x = x; e.row = uint8_t(end); }
  }
  static inline void mark(uint32_t* mk, int lo, int hi) {
    int w0 = lo >> 5, w1 = hi >> 5;
    uint32_t m0 = ~0u << (lo & 31), m1 = ~0u >> (31 - (hi & 31));
    if (w0 == w1) { mk[w0] |= m0 & m1; return; }
    mk[w0] |= m0;
    for (int w = w0 + 1; w < w1; w++) mk[w] = ~0u;
    mk[w1] |= m1;
  }
  static inline int nextMark(const uint32_t* mk, int x) {     // the first marked cell from x, or past the row
    int w = x >> 5; if (w >= MARK_WORDS) return MARK_WORDS * 32;
    uint32_t m = mk[w] & (~0u << (x & 31));
    while (!m) { if (++w == MARK_WORDS) return MARK_WORDS * 32; m = mk[w]; }
    return (w << 5) + __builtin_ctz(m);
  }
#ifdef VEC_SWAPPED
  static inline uint16_t sw(uint16_t v) { return uint16_t((v >> 8) | (v << 8)); }
#else
  static inline uint16_t sw(uint16_t v) { return v; }
#endif
  static inline void blend(uint16_t* dst, const uint8_t* c, uint32_t a) {      // a: 0..255
    if (a >= 255) { *dst = sw(uint16_t(((c[0] & 0xF8) << 8) | ((c[1] & 0xFC) << 3) | (c[2] >> 3))); return; }
    uint16_t v = sw(*dst); int r = (v >> 11) << 3 | (v >> 13), g = ((v >> 5) & 63) << 2 | ((v >> 9) & 3), b = (v & 31) << 3 | ((v >> 2) & 7);
    int k = int(a + (a >> 7));
    r += ((c[0] - r) * k) >> 8; g += ((c[1] - g) * k) >> 8; b += ((c[2] - b) * k) >> 8;
    *dst = sw(uint16_t(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)));
  }
  static inline uint16_t mix(uint16_t v, int c0, int c1, int c2, int k) {   // blend()'s arithmetic, the colour in registers
    v = sw(v); int r = (v >> 11) << 3 | (v >> 13), g = ((v >> 5) & 63) << 2 | ((v >> 9) & 3), b = (v & 31) << 3 | ((v >> 2) & 7);
    r += ((c0 - r) * k) >> 8; g += ((c1 - g) * k) >> 8; b += ((c2 - b) * k) >> 8;
    return sw(uint16_t(((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3)));
  }
  // Turn the accumulated edges into pixels of one colour (or into a clip mask, or with cut, out of
  // one), and leave acc zeroed.
  // Only inside box: outside it the clip mask in use is 0, or the mask being made is never read. gen makes the
  // shape's edges again, for a shape with too many to keep.
  template <class G> void paint(G gen, const uint8_t* col, uint8_t* mask, const uint8_t* maskIn, bool cut, Box box) {
    if (!col && !mask) return;
    int y0 = minY > box.y0 ? minY : box.y0, y1 = maxY < box.y1 ? maxY : box.y1;
    if (y1 < y0 || box.x1 < box.x0) return;
    float op = col ? col[3] * st.alpha / 255.f : 255.f;
    const uint8_t* cm = (col && st.clip >= 0) ? clips[st.clip] : maskIn;
    bool kept = seen <= MAX_EDGES;
    nRest = 0;
    if (kept && y0 > minY) for (int i = 0; i < nEdges; i++) if (edges[i].row < y0) skip(edges[i], y0);
    for (int top = y0; top <= y1; top += band) {
      int bot = top + band <= y1 + 1 ? top + band : y1 + 1;
      minX = STRIDE; maxX = -1;
      if (kept) { for (int i = 0; i < nEdges; i++) if (edges[i].row < bot) walk(edges[i], top, bot); }
      else { direct = true; bandTop = top; bandBot = bot; gen(); direct = false; }
      if (maxX < 0) continue;
      sweep(top, bot, col, op, mask, cm, cut, box.x0, box.x1);
    }
    // Rounding can leave a row's sum short of 0 past its last edge, and a whole-picture sweep carried that on to
    // the shape's farthest cell; so does this, measured only when it happens.
    if (!nRest) return;
    farX = -1; measuring = true; gen(); measuring = false;
    for (int i = 0; i < nRest; i++) {
      int a0 = rest[i].from > box.x0 ? rest[i].from : box.x0, a1 = farX < box.x1 ? farX : box.x1;
      if (a0 <= a1) span(rest[i].y * W, a0, a1, rest[i].s, col, op, mask, cm, cut);
    }
  }
  // A cell nothing was added to has the coverage of the one before, so a row is taken in runs: a marked cell, which
  // changes the running sum, then the cells up to the next one, all at one coverage. Before the first, the sum is 0.
  void sweep(int top, int bot, const uint8_t* col, float op, uint8_t* mask, const uint8_t* cm, bool cut, int bx0, int bx1) {
    for (int y = top; y < bot; y++) {
      float* row = acc + (y - top) * STRIDE; float s = 0;
      uint32_t* mk = marks + (y - top) * MARK_WORDS;
      for (int x = nextMark(mk, minX); x <= maxX;) {
        s += row[x]; row[x] = 0;
        int r = nextMark(mk, x + 1), end = r <= maxX ? r : maxX + 1;
        int a0 = x < bx0 ? bx0 : x, a1 = end - 1 < bx1 ? end - 1 : bx1;
        if (a0 <= a1) span(y * W, a0, a1, s, col, op, mask, cm, cut);
        x = r;
      }
      for (int w = 0; w < MARK_WORDS; w++) mk[w] = 0;
      if (fabsf(s) >= 0.004f && maxX < bx1) rest[nRest++] = {y, maxX + 1, s};
    }
  }
  void span(int at, int x0, int x1, float s, const uint8_t* col, float op, uint8_t* mask, const uint8_t* cm, bool cut) {
    float cov = fabsf(s); if (cov < 0.004f) return;
    uint32_t a = uint32_t((cov > 1 ? 1 : cov) * op + 0.5f);
    if (cut) { for (int x = x0; x <= x1; x++) { uint8_t& m = mask[at + x]; m = uint8_t(m * (255 - a) / 255); } return; }
    if (cm && mask) {
      for (int x = x0; x <= x1; x++) { uint32_t b = a * cm[at + x] / 255; if (b) mask[at + x] = uint8_t(b); }
      return;
    }
    int c0 = col ? col[0] : 0, c1 = col ? col[1] : 0, c2 = col ? col[2] : 0;
    uint16_t solid = sw(uint16_t(((c0 & 0xF8) << 8) | ((c1 & 0xFC) << 3) | (c2 >> 3)));   // blend() at 255
    if (cm) {                                            // the same mask value over the same colour blends once
      const uint8_t* c = cm + at; uint16_t* d = fb + at;
      uint8_t lastK = 0; uint16_t in = 0, out = 0;
      for (int x = x0; x <= x1; x++) {
        uint8_t k = c[x]; if (!k) continue;
        if (k != lastK || d[x] != in) {
          lastK = k; in = out = d[x];
          uint32_t b = a * k / 255;
          if (b >= 255) out = solid; else if (b) out = mix(in, c0, c1, c2, int(b + (b >> 7)));
        }
        d[x] = out;
      }
      return;
    }
    if (!a) return;
    if (mask) { memset(mask + at + x0, int(a), x1 - x0 + 1); return; }
    uint16_t* d = fb + at;
    if (a >= 255) { for (int x = x0; x <= x1; x++) d[x] = solid; return; }
    int k = int(a + (a >> 7));
    uint16_t in = uint16_t(~d[x0]), v = 0;               // a run over a flat colour blends it once
    for (int x = x0; x <= x1; x++) { if (d[x] != in) { in = d[x]; v = mix(in, c0, c1, c2, k); } d[x] = v; }
  }
  void outline() {                                   // the path's own edges, each subpath closed
    for (int i = 0; i < nSubs; i++) {
      const Sub& s = subs[i]; if (s.n < 2) continue;
      const Pt* P = pts + s.start;
      for (int k = 0; k + 1 < s.n; k++) edge(P[k], P[k + 1]);
      edge(P[s.n - 1], P[0]);
    }
  }
  void fill() { auto gen = [this] { outline(); }; trace(gen); paint(gen, st.fill, nullptr, nullptr, false, clipBox()); }
  void fillRect(float x, float y, float w, float h) {
    Pt a = tx(x, y), b = tx(x + w, y), c = tx(x + w, y + h), d = tx(x, y + h);
    bool square = leaning() ? st.own && x <= 0 && y <= 0 && x + w >= W && y + h >= H : st.b == 0 && st.c == 0 && a.x <= 0 && a.y <= 0 && c.x >= W && c.y >= H;
    if (st.clip < 0 && st.alpha == 255 && st.fill[3] == 255 && square) {
      uint16_t v = 0; blend(&v, st.fill, 255); for (int i = rowLo * W; i < rowHi * W; i++) fb[i] = v;      // the background wipe
      return;
    }
    auto gen = [&] { edge(a, b); edge(b, c); edge(c, d); edge(d, a); };
    trace(gen); paint(gen, st.fill, nullptr, nullptr, false, clipBox());
  }
  void clip(bool outside = false) {                  // outside: keep what is not in the path
    auto gen = [this] { outline(); };
    trace(gen);
    if (outside && st.ownClip) { paint(gen, nullptr, clips[st.clip], nullptr, true, boxes[st.clip]); return; }
    if (clipTop >= MAX_CLIPS || !clips[clipTop]) { overflow = true; return; }
    uint8_t* m = clips[clipTop]; const uint8_t* was = st.clip >= 0 ? clips[st.clip] : nullptr;
    Box& b = boxes[clipTop];
    if (!outside) { b = meet(pathBox(), clipBox()); rows(m, nullptr, b, 0); paint(gen, nullptr, m, was, false, b); }
    else if (was) { b = boxes[st.clip]; rows(m, was, b, 0); paint(gen, nullptr, m, nullptr, true, b); }
    else { b = rowsBox(); rows(m, nullptr, b, 255); paint(gen, nullptr, m, nullptr, true, b); }
    st.clip = int8_t(clipTop++); st.ownClip = true;
  }
  // A box of a mask cleared to v, or copied from another.
  static void rows(uint8_t* m, const uint8_t* from, Box b, int v) {
    if (b.x1 < b.x0) return;
    for (int y = b.y0; y <= b.y1; y++) {
      if (from) memcpy(m + y * W + b.x0, from + y * W + b.x0, b.x1 - b.x0 + 1);
      else memset(m + y * W + b.x0, v, b.x1 - b.x0 + 1);
    }
  }

  // ---- strokes: every segment becomes a rectangle and every end or corner a disc, all wound the
  // same way so that where they overlap the coverage just saturates ----
  void disc(Pt c, float hw) {
    int k = hw < 0.8f ? 0 : hw < 2.5f ? 1 : hw < 6 ? 2 : 3, n = k == 0 ? 6 : k == 1 ? 10 : k == 2 ? 16 : 24;
    if (!made[k]) { for (int i = 1; i <= n; i++) { float t = -2 * PI_F * i / n; cs[k][i] = cosf(t); sn[k][i] = sinf(t); } made[k] = true; }
    Pt prev{c.x + hw, c.y};
    for (int i = 1; i <= n; i++) { Pt q{c.x + hw * cs[k][i], c.y + hw * sn[k][i]}; edge(prev, q); prev = q; }
  }
  void strokeLine(const Pt* P, int n, bool closed, float hw) {
    if (n == 1) { disc(P[0], hw); return; }
    int segs = closed ? n : n - 1;
    for (int i = 0; i < segs; i++) {
      Pt p0 = P[i], p1 = P[(i + 1) % n]; float dx = p1.x - p0.x, dy = p1.y - p0.y, len = sqrtf(dx * dx + dy * dy);
      if (len < 1e-4f) continue;
      float nx = -dy / len * hw, ny = dx / len * hw;
      Pt A{p0.x + nx, p0.y + ny}, B{p1.x + nx, p1.y + ny}, C{p1.x - nx, p1.y - ny}, D{p0.x - nx, p0.y - ny};
      edge(A, B); edge(B, C); edge(C, D); edge(D, A);
    }
    for (int i = closed ? 0 : 1; i < (closed ? n : n - 1); i++) {       // corners that turn enough to leave a notch
      Pt a = P[(i + n - 1) % n], b = P[i], c = P[(i + 1) % n];
      float ux = b.x - a.x, uy = b.y - a.y, vx = c.x - b.x, vy = c.y - b.y, lu = sqrtf(ux * ux + uy * uy), lv = sqrtf(vx * vx + vy * vy);
      if (lu < 1e-4f || lv < 1e-4f || (ux * vx + uy * vy) < 0.97f * lu * lv) disc(b, hw);
    }
    if (!closed) { disc(P[0], hw); disc(P[n - 1], hw); }
  }
  void stroke() {
    float sc = scale(), hw = fmaxf(0.5f * st.lineWidth * sc, 0.05f);
    auto gen = [this, sc, hw] { strokeEdges(sc, hw); };
    trace(gen); paint(gen, st.stroke, nullptr, nullptr, false, clipBox());
  }
  void strokeEdges(float sc, float hw) {
    for (int i = 0; i < nSubs; i++) {
      const Sub& s = subs[i]; int n = 0;
      for (int k = 0; k < s.n; k++) { Pt p = pts[s.start + k]; if (!n || fabsf(p.x - tmp[n - 1].x) + fabsf(p.y - tmp[n - 1].y) > 1e-3f) tmp[n++] = p; }
      bool closed = s.closed;
      if (closed && n > 1 && fabsf(tmp[0].x - tmp[n - 1].x) + fabsf(tmp[0].y - tmp[n - 1].y) <= 1e-3f) n--;
      if (!st.nDash) { strokeLine(tmp, n, closed && n > 2, hw); continue; }
      // dashes: walk the line, switching on and off by the pattern
      int total = closed ? n : n - 1, di = 0, m = 0; bool on = true;
      float left = st.dash[0] * sc, skip = st.dashOff * sc;
      auto next = [&]() { di++; on = !on; left = st.dash[di % st.nDash] * sc; if (left <= 0) left = 1e-3f; };
      while (skip > 0) { if (skip >= left) { skip -= left; next(); } else { left -= skip; skip = 0; } }
      if (on) piece[m++] = tmp[0];
      for (int k = 0; k < total; k++) {
        Pt p0 = tmp[k], p1 = tmp[(k + 1) % n]; float dx = p1.x - p0.x, dy = p1.y - p0.y, len = sqrtf(dx * dx + dy * dy), at = 0;
        while (len - at > left) {
          at += left; Pt q{p0.x + dx * at / len, p0.y + dy * at / len};
          if (on) { piece[m++] = q; strokeLine(piece, m, false, hw); m = 0; } else piece[m++] = q;
          next(); if (!on) m = 0;
        }
        left -= len - at;
        if (on) piece[m++] = p1;
      }
      if (on && m > 0) strokeLine(piece, m, false, hw);
    }
  }
};

}  // namespace vec
