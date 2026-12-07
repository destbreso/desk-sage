// The checks' native programs (emulator/checks/native.mjs): keyed by what they are built from, never by file dates,
// and kept in a folder of this user's alone. Skipped without clang++.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, utimesSync, lstatSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildNative, nativeHome } from '../checks/native.mjs';

const clang = spawnSync('clang++', ['--version']).status === 0;

test('a header changed under an older date builds a new program, and the old one is not run', { skip: !clang && 'clang++ is not installed' }, () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-native-')), built = [];
  try {
    const src = join(dir, 'probe.cpp'), hdr = join(dir, 'probe.h');
    writeFileSync(src, '#include <cstdio>\n#include "probe.h"\nint main() { printf("%d\\n", PROBE); }\n');
    writeFileSync(hdr, '#define PROBE 1\n');
    built.push(buildNative(src));
    assert.equal(execFileSync(built[0]).toString().trim(), '1');
    writeFileSync(hdr, '#define PROBE 2\n');
    const old = new Date('2001-01-01');
    utimesSync(hdr, old, old); utimesSync(src, old, old);
    built.push(buildNative(src));
    assert.notEqual(built[1], built[0]);
    assert.equal(execFileSync(built[1]).toString().trim(), '2');
    assert.equal(buildNative(src), built[1], 'built once');
    built.push(buildNative(src, [], ['-O0', '-std=c++17']));
    assert.notEqual(built[2], built[1], 'other flags, another program');
  } finally {
    for (const f of built) rmSync(f, { force: true });
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the programs\' folder is this user\'s alone', () => {
  const st = lstatSync(nativeHome());
  assert.ok(st.isDirectory() && !st.isSymbolicLink());
  if (process.getuid) { assert.equal(st.uid, process.getuid()); assert.equal(st.mode & 0o077, 0); }
});
