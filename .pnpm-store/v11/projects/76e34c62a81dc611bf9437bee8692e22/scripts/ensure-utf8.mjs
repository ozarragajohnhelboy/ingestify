/**
 * Fail the build if any JS/TS source is UTF-16 (Windows editors sometimes save this way).
 * Converts nothing — reports paths so CI/Docker fails with a clear message.
 */
import { readdir, readFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const ROOT = join(scriptDir, "..", "src");
const EXT = new Set([".js", ".jsx", ".ts", ".tsx"]);

async function walk(dir, out = []) {
  for (const name of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, name.name);
    if (name.isDirectory()) await walk(path, out);
    else if (EXT.has(name.name.slice(name.name.lastIndexOf(".")))) out.push(path);
  }
  return out;
}

const bad = [];
for (const file of await walk(ROOT)) {
  const buf = await readFile(file);
  if (buf.length >= 2 && buf[1] === 0) bad.push(relative(join(scriptDir, ".."), file));
}

if (bad.length) {
  console.error(
    "UTF-16 source files break Vite/esbuild. Re-save as UTF-8 in Cursor (status bar → UTF-8):\n" +
      bad.map((p) => `  - ${p}`).join("\n")
  );
  process.exit(1);
}
