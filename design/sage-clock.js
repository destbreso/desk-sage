// The clock (sheet 25): the time as a picture for Sage's glyph engine (sage-glyphs.js) to read cell by cell, in three
// looks. A: the hours over the minutes in Menlo Bold, the colon a square in its eyes' green, so it forms first as its
// eyes do. B: the same on one line. C: seven segments stacked, each bar two cells thick so every stroke reads in the
// glyph grid, with A's colon in the gap between the hours and the minutes (sheet 26). The board draws the clock itself
// (firmware/src/clock.h) from the cells tools/clock_cells.mjs reads from this file. Part of Sage's art: see
// LICENSE-ART.md.
(function () {
  const GREEN = "#9be59a", CREAM = "#f2ede2";
  const SEG = { 0: "abcdef", 1: "bc", 2: "abged", 3: "abgcd", 4: "fgbc", 5: "afgcd", 6: "afgedc", 7: "abc", 8: "abcdefg", 9: "abcdfg", "-": "g", " ": "" };
  const LOOKS = ["a", "b", "c"];

  /**
   * The time as a picture: `chars` the four places (the hours' tens and units, the minutes' tens and units), each a
   * digit, "-" for a time it does not know, or " " for nothing there; `colon` whether the colon shows.
   */
  function digits(o, look, chars, colon) {
    o.fillStyle = "#000"; o.fillRect(0, 0, 240, 240);
    o.textAlign = "center"; o.textBaseline = "middle";
    const hh = chars[0] + chars[1], mm = chars[2] + chars[3];
    if (look === "a") {
      o.font = "900 112px 'SF Mono', Menlo, monospace"; o.fillStyle = CREAM;
      o.fillText(hh, 120, 66); o.fillText(mm, 120, 176);
      if (colon) { o.fillStyle = GREEN; o.fillRect(112, 112, 16, 16); }
    } else if (look === "b") {
      o.font = "900 74px 'SF Mono', Menlo, monospace"; o.fillStyle = CREAM;
      o.fillText(hh, 58, 120); o.fillText(mm, 182, 120);
      if (colon) { o.fillStyle = GREEN; o.fillRect(112, 92, 16, 16); o.fillRect(112, 132, 16, 16); }
    } else {
      const bar = (x, y, w, h) => o.fillRect(x, y, w, h);
      const seg = (ch, x, y, w, h, t) => {
        o.fillStyle = CREAM;
        for (const s of SEG[ch]) ({ a: () => bar(x, y, w, t), g: () => bar(x, y + h / 2 - t / 2, w, t), d: () => bar(x, y + h - t, w, t),
          f: () => bar(x, y, t, h / 2), e: () => bar(x, y + h / 2, t, h / 2), b: () => bar(x + w - t, y, t, h / 2), c: () => bar(x + w - t, y + h / 2, t, h / 2) })[s]();
      };
      seg(chars[0], 24, 20, 80, 92, 16); seg(chars[1], 136, 20, 80, 92, 16);
      seg(chars[2], 24, 128, 80, 92, 16); seg(chars[3], 136, 128, 80, 92, 16);
      if (colon) { o.fillStyle = GREEN; o.fillRect(112, 112, 16, 16); }
    }
  }

  /** The glyph engine on the time: its source drawing swapped for the digits for one call (`glyph` as SageGlyphs takes it). */
  function frame(ctx, look, chars, glyph, tick) {
    const keep = SageDraw.drawSage;
    SageDraw.drawSage = (o) => digits(o, look, chars, glyph.colon ?? true);
    try { SageGlyphs.draw(ctx, { glyph }, tick); } finally { SageDraw.drawSage = keep; }
  }

  window.SageClock = { LOOKS, digits, frame };
})();
