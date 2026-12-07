// Run before packaging (npm's vscode:prepublish, which vsce runs): copies into the extension what it plays and lists
// from this repository, so the installed extension needs nothing from the checkout.
// - webview/emulator/: the emulator's board (emulator/*.mjs), which the panel runs as a replica of the real board, fed
//   the lines the bridge sends it, so its picture is the board's own pixels from the same art. Each file keeps its
//   header: clock.mjs and clock_cells.mjs are Sage's art (CC BY-NC-ND 4.0), the rest MIT.
// - webview/acts.json: what each act is for, from the mind's own table (mind/table.mjs: each reaction's words), for
//   the act picker.
//   node tools/vscode/build/vendor.mjs
import { copyFileSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = join(HERE, '..', '..', '..'), OUT = join(HERE, '..', 'webview');

// the board and everything it imports, followed from board.mjs
const want = ['board.mjs'], seen = new Set();
while (want.length) {
  const f = want.pop();
  if (seen.has(f)) continue;
  seen.add(f);
  for (const [, dep] of readFileSync(join(ROOT, 'emulator', f), 'utf8').matchAll(/^import .* from '\.\/([a-z_]+\.mjs)';/gm)) want.push(dep);
}
rmSync(join(OUT, 'emulator'), { recursive: true, force: true });
mkdirSync(join(OUT, 'emulator'), { recursive: true });
for (const f of [...seen].sort()) copyFileSync(join(ROOT, 'emulator', f), join(OUT, 'emulator', f));

const { REACTIONS } = await import(pathToFileURL(join(ROOT, 'mind', 'table.mjs')).href);
const acts = {};
for (const r of Object.values(REACTIONS)) for (const a of Object.keys(r.acts)) (acts[a] ||= []).includes(r.what) || acts[a].push(r.what);
writeFileSync(join(OUT, 'acts.json'), JSON.stringify(acts, null, 1) + '\n');
console.log(`copied ${seen.size} emulator modules (${[...seen].sort().join(', ')}); ${Object.keys(acts).length} acts described`);
