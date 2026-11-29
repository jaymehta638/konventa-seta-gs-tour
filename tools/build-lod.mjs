// Builds the streamed level-of-detail scene (public/assets/lod/) from the source PLY.
//
//   LOD 0: full capture (~5.0M splats)     LOD 2: 20% (~1.0M)
//   LOD 1: 50%            (~2.5M)          LOD 3:  8% (~0.4M)
//
// The engine streams chunks of these levels by distance and splat budget: nearby areas render at
// full detail, distant ones at coarser levels, and the first view only needs a fraction of the data.
//
// Usage: node tools/build-lod.mjs <scene.ply> [gpuIndex]
// Needs ~3 GB RAM. gpuIndex picks the GPU for SOG compression (see `npx splat-transform --list-gpus`).

import { execFileSync } from 'child_process';
import fs from 'fs';

const [ply, gpu] = process.argv.slice(2);
if (!ply) {
    console.error('Usage: node tools/build-lod.mjs <scene.ply> [gpuIndex]');
    process.exit(1);
}
const run = (...args) => {
    console.log('> splat-transform', args.join(' '));
    execFileSync('npx', ['splat-transform', '-w', ...(gpu ? ['-g', gpu] : []), ...args], { stdio: 'inherit', shell: true });
};

fs.mkdirSync('work', { recursive: true });
run(ply, '--decimate', '50%', 'work/lod1.ply');
run('work/lod1.ply', '--decimate', '40%', 'work/lod2.ply');
run('work/lod2.ply', '--decimate', '40%', 'work/lod3.ply');
fs.rmSync('public/assets/lod', { recursive: true, force: true });
run(ply, '-l', '0', 'work/lod1.ply', '-l', '1', 'work/lod2.ply', '-l', '2', 'work/lod3.ply', '-l', '3',
    // Small chunks (~128k splats, ~8 m): nearby full detail streams in quickly.
    '--lod-chunk-count', '128', '--lod-chunk-extent', '8', 'public/assets/lod/lod-meta.json');
console.log('Done: public/assets/lod/');
