// Splits a scene file into parts under a size limit, so it can be served by hosts that cap
// file size (Cloudflare Pages allows 25 MiB per file). The browser downloads the parts in
// parallel and joins them back into the original file (see download() in src/main.js).
//
//   node tools/split-scene.mjs <scene.sog> <outDir> [maxMiB]
//
// Prints the part list to paste into CONFIG.sceneParts.

import { readFileSync, writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { join, basename } from 'node:path';

const [src, outDir, maxArg] = process.argv.slice(2);
if (!src || !outDir) {
    console.error('Usage: node tools/split-scene.mjs <scene.sog> <outDir> [maxMiB]');
    process.exit(1);
}
const maxBytes = (Number(maxArg) || 24) * 1024 * 1024;
const data = readFileSync(src);
const count = Math.ceil(data.length / maxBytes);
const size = Math.ceil(data.length / count);

rmSync(outDir, { recursive: true, force: true });
mkdirSync(outDir, { recursive: true });
const names = [];
for (let i = 0; i < count; i++) {
    const name = `${basename(src)}.${i + 1}`;
    writeFileSync(join(outDir, name), data.subarray(i * size, (i + 1) * size));
    names.push(name);
}
console.log(`${data.length} bytes -> ${count} parts of up to ${size} bytes:`);
console.log(JSON.stringify(names));
