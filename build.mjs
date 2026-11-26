// Clean Copy build: one source tree, one folder per browser.
//   node build.mjs            -> dist/chrome and dist/safari
//   node build.mjs chrome     -> dist/chrome only
// No dependencies; needs Node 18+.

import { cpSync, rmSync, mkdirSync, readdirSync, copyFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));
const src = join(root, "src");
const targets = process.argv.slice(2).length ? process.argv.slice(2) : ["chrome", "safari"];

for (const target of targets) {
  const out = join(root, "dist", target);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });

  for (const entry of readdirSync(src)) {
    if (/^manifest\..+\.json$/.test(entry)) continue;
    cpSync(join(src, entry), join(out, entry), { recursive: true });
  }
  copyFileSync(join(src, `manifest.${target}.json`), join(out, "manifest.json"));
  console.log(`Built dist/${target}`);
}
