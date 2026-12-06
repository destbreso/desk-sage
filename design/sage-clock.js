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

  // When the time changes, only the places that change move, made of the same glyphs (sheet 27): the engine draws the
  // places that stay and the colon, and the moving ones are drawn over it. ways: 0 particles, 1 rain, 2 decode, 3 the
  // hour (particles at their biggest, from the colon out), 4 the night (the rain, slower and softer). The arcs are
  // 4k(1 - k) where the sheet drew sin(pi k): the same arch, and the board computes it to the bit.
  const ease = (u) => u * u * (3 - 2 * u), clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  function cellsOf(look, chars, moves) {             // the moving places alone, as the engine reads them, row by row
    const o = Object.assign(document.createElement("canvas"), { width: 240, height: 240 }).getContext("2d", { willReadFrequently: true });
    digits(o, look, chars.map((ch, i) => (moves[i] ? ch : " ")), false);
    const d = o.getImageData(0, 0, 240, 240).data, out = [];
    for (let r = 0; r < 30; r++) for (let c = 0; c < 30; c++) {
      let R = 0, G = 0, B = 0;
      for (let y = r * 8; y < r * 8 + 8; y++) for (let x = c * 8; x < c * 8 + 8; x++) { const i = (y * 240 + x) * 4; R += d[i]; G += d[i + 1]; B += d[i + 2]; }
      R /= 64; G /= 64; B /= 64;
      if (0.2126 * R + 0.7152 * G + 0.0722 * B >= 12) out.push(r * 30 + c);
    }
    return out;
  }
  function moving(from, to, way, u, t) {             // [x, y, glyph, alpha, flash] of each moving glyph
    const { RAIN, hash } = SageGlyphs, out = [], glyph = (a, b, T) => RAIN[Math.floor(hash(a, b, Math.floor(T / 3)) * RAIN.length)];
    const at = (k) => [(k % 30) * 8 + 4, Math.floor(k / 30) * 8 + 4];
    if ((way === 0 || way === 3) && from.length && to.length) {
      const big = way === 3, n = Math.max(from.length, to.length);
      for (let i = 0; i < n; i++) {
        const [x0, y0] = at(from[Math.floor((i * from.length) / n)]), [x1, y1] = at(to[Math.floor((i * to.length) / n)]);
        const d = big ? 0.3 * Math.min(1, Math.sqrt((x0 - 120) * (x0 - 120) + (y0 - 120) * (y0 - 120)) / 170) : 0.25 * hash(i, 7);
        const k = ease(clamp01((u - d) / (big ? 0.7 : 0.75))), arch = 4 * k * (1 - k), size = big ? 2 : 1;
        out.push([x0 + (x1 - x0) * k + arch * (hash(i, 9) - 0.5) * 40 * size, y0 + (y1 - y0) * k - arch * (18 + 30 * hash(i, 8)) * size, glyph(i, 0, t), 1, k > 0.92 ? (1 - k) * 12 : 0]);
      }
    } else if (way !== 2) {
      for (const k of from) { const [x, y] = at(k), c = k % 30, r = Math.floor(k / 30), g0 = Math.max(0, u * 1.6 - 0.2 * hash(c, r, 3)); if (g0 < 1) out.push([x, y + g0 * g0 * 200, glyph(c, r, t), 1 - g0, 0]); }
      for (const k of to) { const [x, y] = at(k), c = k % 30, r = Math.floor(k / 30), f0 = (u - 0.45) * 2 - 0.3 * hash(c, r, 4); if (f0 > 0) out.push([x, y, glyph(c, r, t), 1, Math.max(0, 1 - f0 * 4)]); }
    } else {
      const row = u * 34 - 2, inFrom = new Set(from), inTo = new Set(to);
      const cell = (k, was, will) => {
        const c = k % 30, r = Math.floor(k / 30), settled = r < row - 1, near = Math.abs(r - row) < 1.2, a = settled ? (will ? 1 : 0) : was || will ? 0.75 : 0;
        if (a > 0) out.push([c * 8 + 4, r * 8 + 4, glyph(c, r, settled ? 0 : t * 3), a, near ? 1 : settled ? 0 : 0.25]);
      };
      for (const k of from) cell(k, true, inTo.has(k));
      for (const k of to) if (!inFrom.has(k)) cell(k, false, true);
    }
    return out.filter(([, y]) => y <= 248);
  }
  /** The time changing from `from` to `to` (four places each) in a way, u from 0 to 1, over the rain at tick t. */
  function change(ctx, look, from, to, way, u, glyph, tick) {
    const moves = from.map((ch, i) => ch !== to[i]);
    frame(ctx, look, to.map((ch, i) => (moves[i] ? " " : ch)), glyph, tick);
    const soft = way === 4, rgba = (r, g, b, a) => `rgba(${r},${g},${b},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
    ctx.font = SageGlyphs.KANA(9); ctx.textAlign = "center"; ctx.textBaseline = "middle";
    for (const [x, y, ch, a, fl] of moving(cellsOf(look, from, moves), cellsOf(look, to, moves), way, u, glyph.t ?? tick)) {
      const k = soft ? 0.6 : 1;
      ctx.fillStyle = fl > 0 ? rgba(235, 255, 230, a * (0.6 + 0.4 * fl) * k) : soft ? rgba(210, 255, 200, a * k) : rgba(232, 228, 216, a);
      ctx.fillText(ch, Math.round(x), Math.round(y));
    }
  }

  window.SageClock = { LOOKS, digits, frame, change };
})();
