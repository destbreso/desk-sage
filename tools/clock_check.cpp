// Builds the clock's frames with the firmware's own firmware/src/clock.h and draws them with glyphs.h, on the Mac, for
// emulator/checks/clock_fidelity.mjs, which holds the emulator's emulator/clock.mjs to it. Built with fused
// multiply-add off: the board's doubles have none, and JavaScript's neither.
// stdin:  u32 length and the art's atlas, as the .bin stores it; then per frame: i32 look, i32 four places (0 to 9, 10
//         for "-", -1 for nothing), i32 colon, i32 mode, f64 reveal, f64 rain, i32 green ink, f64 t, i32 the way the
//         time changes (-1 none), i32 four places it changes from, f64 u (how far through the change)
// stdout: "found <n>" on its own line; then per frame: u32 length, the glyph frame's bytes, and its 240*240 RGB565
//         pixels as glyphs.h draws them
#include <cstdio>
#include <vector>
#include "clock.h"

int main() {
  uint32_t len;
  if (fread(&len, 4, 1, stdin) != 1) return 1;
  std::vector<uint8_t> atlas(len);
  if (fread(atlas.data(), 1, len, stdin) != len) return 1;
  glyphs::Atlas a;
  const uint8_t* p = atlas.data();
  if (!glyphs::parseAtlas(p, atlas.data() + len, a)) { fprintf(stderr, "bad atlas\n"); return 2; }
  static clockface::Face face;
  static clockface::Change change;
  printf("found %d\n", clockface::learn(face, a));
  fflush(stdout);
  std::vector<uint8_t> out(clockface::FRAME_BYTES);
  std::vector<uint16_t> fb(glyphs::W * glyphs::H);
  struct { int32_t look, chars[4], colon, mode; double reveal, rain; int32_t green; double t; int32_t way, from[4]; double u; } r;
  while (fread(&r.look, 4, 1, stdin) == 1 && fread(r.chars, 4, 4, stdin) == 4 && fread(&r.colon, 4, 1, stdin) == 1 &&
         fread(&r.mode, 4, 1, stdin) == 1 && fread(&r.reveal, 8, 1, stdin) == 1 && fread(&r.rain, 8, 1, stdin) == 1 &&
         fread(&r.green, 4, 1, stdin) == 1 && fread(&r.t, 8, 1, stdin) == 1 && fread(&r.way, 4, 1, stdin) == 1 &&
         fread(r.from, 4, 4, stdin) == 4 && fread(&r.u, 8, 1, stdin) == 1) {
    int8_t chars[4] = {int8_t(r.chars[0]), int8_t(r.chars[1]), int8_t(r.chars[2]), int8_t(r.chars[3])}, still[4];
    int8_t from[4] = {int8_t(r.from[0]), int8_t(r.from[1]), int8_t(r.from[2]), int8_t(r.from[3])};
    bool moving = r.way >= 0 && clockface::prepare(change, r.look, r.way, from, chars, still);
    clockface::read(face, r.look, moving ? still : chars, r.colon != 0);
    uint32_t n = clockface::frame(face, out.data(), r.mode, r.reveal, r.rain, r.green != 0, r.t, moving ? &change : nullptr, r.u);
    glyphs::draw(fb.data(), a, out.data(), n);
    fwrite(&n, 4, 1, stdout); fwrite(out.data(), 1, n, stdout); fwrite(fb.data(), 2, fb.size(), stdout);
  }
  return 0;
}
