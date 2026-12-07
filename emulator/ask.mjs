// The question a new program asks on the glass before the board takes it: firmware/src/ask.h, byte for byte (a test
// builds both and compares them). A download sign, three rings for the three taps that say yes, each filled as its tap
// lands, and a bar draining over the time left; once the yes is given, the three rings filled and no bar.

export const STEPS = 120;                          // the bar's steps over the wait: a quarter of a second each over 30 s
export const MAX = 256;

// taps: the taps of the run so far (0 to 3); left: the bar, 0 to STEPS; yes: the yes is given. The instructions.
export function screen(taps, left, yes) {
  const b = [];
  const u8 = v => b.push(v & 255);
  const s16 = v => { v = Math.max(-32768, Math.min(32767, v)); u8(v & 255); u8((v >> 8) & 255); };
  const px = v => s16(v * 16);
  const rgba = (r, g, bl, a) => { u8(r); u8(g); u8(bl); u8(a); };
  const move = (x, y) => { u8(3); px(x); px(y); };
  const line = (x, y) => { u8(4); px(x); px(y); };
  taps = Math.max(0, Math.min(3, taps));
  left = Math.max(0, Math.min(STEPS, left));
  u8(20); rgba(0, 0, 0, 255); u8(10); px(0); px(0); px(240); px(240);                     // the glass, black
  u8(20); rgba(255, 241, 220, 255); u8(21); rgba(255, 241, 220, 255);
  u8(22); s16(4 * 16);                                                                     // the download sign
  u8(1); move(120, 36); line(120, 84); move(100, 66); line(120, 86); line(140, 66);
  move(94, 102); line(146, 102); u8(12);
  u8(22); s16(3 * 16);                                                                     // the three rings
  for (let i = 0; i < 3; i++) {
    u8(1); u8(7); px(78 + 42 * i); px(150); px(15); s16(-25736); s16(0); u8(0);
    u8(yes || i < taps ? 11 : 12);
  }
  if (!yes) {                                                                              // the time left
    u8(22); s16(2 * 16);
    u8(1); u8(9); px(40); px(196); px(160); px(12); u8(12);
    if (left) { u8(10); px(43); px(199); s16(Math.trunc(154 * 16 * left / STEPS)); px(6); }
  }
  return new Uint8Array(b);
}
