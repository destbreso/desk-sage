// The checks' native programs: tools/<name>.cpp built with clang++ and the firmware's own headers. Each is kept under a
// hash of everything it is built from (the compiler, its flags, the source and every header it could include), never
// by file dates: a checkout of another commit, or files with older dates, must never run a program built from other
// sources. They live in a folder of the temporary directory that is this user's alone.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, mkdirSync, lstatSync, existsSync, renameSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, basename, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const DAY_MS = 24 * 3600 * 1000;
let compiler = null;

export function nativeHome() {
  const uid = process.getuid ? process.getuid() : null;
  const dir = join(tmpdir(), `desk-sage-native${uid === null ? '' : '-' + uid}`);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  // a shared temporary directory (as /tmp is on Linux): run nothing another user could have put there
  const st = lstatSync(dir);
  if (!st.isDirectory() || (uid !== null && (st.uid !== uid || (st.mode & 0o077))))
    throw new Error(`${dir} is not a folder of this user's alone`);
  return dir;
}

// What a program is built from, hashed: the compiler's version, the flags, the source, and every header in the source's
// folder and in each folder it includes from (more than it uses, so no include is ever missed).
export function nativeKey(src, includes = [], flags = []) {
  compiler ??= execFileSync('clang++', ['--version']).toString();
  const hash = createHash('sha256').update(compiler);
  hash.update(`\0${flags.join(' ')}\0${includes.map(d => relative(ROOT, d)).join(' ')}\0`);
  const dirs = [...new Set([dirname(src), ...includes])];
  const files = [src, ...dirs.flatMap(d => readdirSync(d).filter(n => n.endsWith('.h')).sort().map(n => join(d, n)))];
  for (const f of files) hash.update(`${relative(ROOT, f)}\0`).update(readFileSync(f)).update('\0');
  return hash.digest('hex').slice(0, 16);
}

// The program built from src, built now if no program of these sources is there yet. It is written under another
// name and renamed, so a test running beside this one never runs it half written.
export function buildNative(src, includes = [], flags = ['-O2', '-std=c++17']) {
  const dir = nativeHome(), name = basename(src, '.cpp');
  const exe = join(dir, `${name}-${nativeKey(src, includes, flags)}`);
  if (existsSync(exe)) return exe;
  const part = `${exe}.${process.pid}.part`;
  try {
    execFileSync('clang++', [...flags, ...includes.flatMap(d => ['-I', d]), src, '-o', part]);
    renameSync(part, exe);
  } finally {
    rmSync(part, { force: true });
  }
  // older builds of the same program, left a day (another checkout may still be running one)
  for (const f of readdirSync(dir))
    if (f.startsWith(`${name}-`) && join(dir, f) !== exe) {
      try { if (Date.now() - statSync(join(dir, f)).mtimeMs > DAY_MS) rmSync(join(dir, f), { force: true }); } catch {}
    }
  return exe;
}
