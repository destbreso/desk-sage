// What a task or a terminal command is, for Sage: a build, a test or something else, and whether it worked. Read from a
// task's group or name and a command's own text here in the editor; only the kind and a yes or no leave it.
'use strict';

// (the bridge's own patterns for a test and a build command, COMMANDS in tools/buddy_bridge.py; a test in the bridge's
// suite keeps them the same)
const TESTS = /\b(pytest|unittest|jest|vitest|mocha|rspec|phpunit|go test|cargo test|swift test|ctest|(npm|pnpm|yarn|bun)( run)? test|make (test|check))\b/;
const BUILDS = /\b((npm|pnpm|yarn|bun) run build|cargo build|go build|pio run|xcodebuild|docker build|tsc)\b/;
// exit status 1 from these is an answer (nothing found, they differ), not a failure
const ONE_IS_AN_ANSWER = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag', 'ack', 'diff', 'cmp', 'test', '[']);
const WRAPPERS = new Set(['nice', 'time', 'command', 'exec', 'sudo', 'env', 'nohup']);

/** "build", "test" or "task": by the task's group when it has one, else by its name */
function taskKind(task) {
  const group = task && task.group && task.group.id;
  if (group === 'build' || group === 'test') return group;
  const name = String((task && task.name) || '');
  return /test/i.test(name) ? 'test' : /\b(build|compile)/i.test(name) ? 'build' : 'task';
}

/** the program a command's exit status comes from: the last of its last pipeline, past wrappers and assignments */
function lastProgram(line) {
  const parts = String(line).split(/&&|\|\||;|\n/).filter((s) => s.trim());
  const pipeline = (parts[parts.length - 1] || '').split('|');
  const words = (pipeline[pipeline.length - 1] || '').trim().split(/\s+/);
  while (words.length && (WRAPPERS.has(words[0]) || /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[0]))) {
    const w = words.shift();
    if (w === 'nice' && words[0] === '-n') words.splice(0, 2);
    while (words.length && words[0].startsWith('-') && (w === 'nice' || w === 'env' || w === 'sudo')) words.shift();
  }
  return (words[0] || '').split('/').pop();
}

/**
 * A command that ended in the terminal: { kind: "build" | "test" | "command", ok }, or null when its status is not known
 * or a signal stopped it (Ctrl-C is 130), which is no failure of its own.
 */
function commandKind(line, exitCode) {
  if (typeof exitCode !== 'number' || exitCode < 0 || exitCode >= 128) return null;
  const text = String(line || ''), kind = TESTS.test(text) ? 'test' : BUILDS.test(text) ? 'build' : 'command';
  return { kind, ok: exitCode === 0 || (exitCode === 1 && kind === 'command' && ONE_IS_AN_ANSWER.has(lastProgram(text))) };
}

module.exports = { taskKind, commandKind, lastProgram, TESTS, BUILDS };
