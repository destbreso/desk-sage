// The emulator's renderer against the firmware's own vec.h (tools/vec_check.cpp, built with clang++):
// every instruction frame of the test card and its clip, within the bake's tolerance. Skipped without clang++.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { compare, buildVecCheck, MAX_MEAN, MAX_FAR } from '../checks/vec_fidelity.mjs';
import { Canvas, W, H } from '../vec.mjs';

const clang = spawnSync('clang++', ['--version']).status === 0;

for (const name of ['testcard.bin', 'ping.clip']) {
  test(`${name}: drawn as vec.h draws it`, { skip: !clang && 'clang++ is not installed' }, t => {
    const r = compare(fileURLToPath(new URL(`../testcard/${name}`, import.meta.url)));
    t.diagnostic(JSON.stringify(r));
    assert.ok(r.frames > 0);
    assert.deepEqual(r.outside, []);
    assert.equal(r.overflowDisagrees, 0);
    assert.ok(r.worstMean <= MAX_MEAN && r.worstFar <= MAX_FAR);
  });
}

// Every instruction cut short at the end of a frame (each length short of its operands, 24's dashes too) stops the frame
// there, in vec.mjs and in vec.h alike: overflow said, the instructions before it drawn, nothing read past the frame.
test('an instruction cut short stops the frame, in both renderers', { skip: !clang && 'clang++ is not installed' }, () => {
  const ARGS = { 3: 4, 4: 4, 5: 8, 6: 12, 7: 11, 8: 15, 9: 8, 10: 8, 16: 4, 17: 2, 18: 4, 19: 12, 20: 4, 21: 4, 22: 2, 23: 1, 25: 10, 26: 2, 28: 6 };
  const before = [20, 255, 0, 0, 255, 10, 0, 0, 0, 0, 0x80, 7, 0x80, 7];     // red, then a rect over the whole picture
  const cases = [];
  for (const [op, n] of Object.entries(ARGS)) for (let k = 0; k < n; k++) cases.push([...before, +op, ...new Array(k).fill(16)]);
  for (let k = 0; k < 6; k++) cases.push([...before, 24, 3, ...new Array(k).fill(16)]);         // three dashes, fewer than 6 bytes of them
  const cv = new Canvas(), rgba = new Uint8Array(W * H * 4), feed = [];
  for (const ops of cases) {
    const buf = new Uint8Array(ops);
    cv.play(buf, 0, buf.length);
    assert.equal(cv.overflow, true, `instruction ${ops[before.length]} cut to ${ops.length - before.length - 1} bytes`);
    for (let i = 0; i < W * H; i++) {
      const v = cv.fb[i];
      rgba[i * 4] = ((v >> 11) << 3) | (v >> 13); rgba[i * 4 + 1] = (((v >> 5) & 63) << 2) | ((v >> 9) & 3); rgba[i * 4 + 2] = ((v & 31) << 3) | ((v >> 2) & 7); rgba[i * 4 + 3] = 255;
    }
    assert.equal(cv.fb[60 * W + 60], 0xF800, 'the rect before it is drawn');
    const head = Buffer.alloc(4); head.writeUInt32LE(buf.length);
    feed.push(head, Buffer.from(buf), Buffer.from(rgba));
  }
  const rows = spawnSync(buildVecCheck(), { input: Buffer.concat(feed), maxBuffer: 1 << 26 }).stdout.toString().trim().split('\n');
  assert.equal(rows.length, cases.length);
  for (const [i, row] of rows.entries()) assert.deepEqual(row.split(' ').map(Number), [0, 0, 1], `case ${i}: vec.h draws the same and overflows`);
});
