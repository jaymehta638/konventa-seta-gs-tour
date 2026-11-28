// Generates a walkable height grid (collision proxy) directly from the Gaussian Splat capture.
//
// Splats have no surfaces, so we derive one: the scene is split into small cells on the ground
// plane. For each cell we estimate the floor height from the lowest dense splats, and mark the
// cell as blocked if there is a dense cluster of splats at body height (walls, doors, objects).
// Finally only cells connected to the spawn point by walkable steps are kept, so the user
// can't reach outside areas that weren't captured properly.
//
// Usage: node tools/gen-collision.mjs <scene.ply> <out.json> [spawnX spawnZ]
// Output is in PlayCanvas world space (scene rotated 180° around Z: x -> -x, y -> -y).

import fs from 'fs';

const [plyPath, outPath, sx = '0', sz = '0'] = process.argv.slice(2).filter((a) => a !== '--force');
if (!plyPath || !outPath) {
    console.error('Usage: node tools/gen-collision.mjs <scene.ply> <out.json> [spawnX spawnZ]');
    process.exit(1);
}

const P = {
    cell: 0.2,           // grid resolution in metres
    minOpacity: 0.3,     // ignore faint splats (haze, floaters)
    floorSearch: [-1.0, 1.2], // floor must be within this height range
    bodyMin: 0.4,        // obstacle band above the floor ...
    bodyMax: 1.8,        // ... up to head height
    obstacleDensity: 0.35, // obstacle-band splats relative to the cell's floor splats
    obstacleMinCount: 25,
    stepHeight: 0.3,     // max height difference between neighbouring cells
    minFloorCount: 6,
    // Capture quality: near the edges of a capture the splats get big and blurry.
    // Areas whose median splat size (within 0-3 m height, 1 m cells) is above this are not walkable.
    qualityCell: 1.0,
    // 4 cm: lower values also flagged sharp, open paved squares (large flat floor splats) as blurry.
    maxMedianSplatSize: 0.04,
    holeFillPasses: 2,
    // Grid extent = splat position percentiles plus a margin. Must be wide enough that
    // walkable streets are not cut off at the edge of the grid.
    boundsPct: 0.001,
    boundsMargin: 3
};

// Don't silently throw away edits made in the collision editor (?edit).
try {
    if (JSON.parse(fs.readFileSync(outPath, "utf8")).editedManually && !process.argv.includes("--force")) {
        console.error(`${outPath} contains manual edits from the collision editor. Re-run with --force to overwrite them.`);
        process.exit(1);
    }
} catch { /* no existing file */ }

// ---------- Read PLY ----------
const fd = fs.openSync(plyPath, 'r');
const head = Buffer.alloc(16384);
fs.readSync(fd, head, 0, head.length, 0);
const hs = head.toString('latin1');
const hEnd = hs.indexOf('end_header\n') + 'end_header\n'.length;
const count = +hs.match(/element vertex (\d+)/)[1];
const props = [...hs.slice(0, hEnd).matchAll(/property float (\S+)/g)].map((m) => m[1]);
const stride = props.length * 4;
let io = props.indexOf('opacity_linear');
const opacityIsLogit = io < 0;
if (io < 0) io = props.indexOf('opacity');

const xs = new Float32Array(count), ys = new Float32Array(count), zs = new Float32Array(count);
const sizes = new Float32Array(count);
const is0 = props.indexOf('scale_0');
let n = 0;
const CHUNK = 20000;
const buf = Buffer.alloc(stride * CHUNK);
for (let start = 0; start < count; start += CHUNK) {
    const m = Math.min(CHUNK, count - start);
    fs.readSync(fd, buf, 0, m * stride, hEnd + start * stride);
    for (let i = 0; i < m; i++) {
        const o = i * stride;
        let op = buf.readFloatLE(o + io * 4);
        if (opacityIsLogit) op = 1 / (1 + Math.exp(-op));
        if (op < P.minOpacity) continue;
        xs[n] = -buf.readFloatLE(o);
        ys[n] = -buf.readFloatLE(o + 4);
        zs[n] = buf.readFloatLE(o + 8);
        sizes[n] = Math.exp(Math.max(buf.readFloatLE(o + is0 * 4), buf.readFloatLE(o + is0 * 4 + 4), buf.readFloatLE(o + is0 * 4 + 8)));
        n++;
    }
}
fs.closeSync(fd);
console.log(`read ${count} splats, ${n} above opacity ${P.minOpacity}`);

// ---------- Bin into cells ----------
// Use percentiles rather than min/max so far-away stray splats don't blow up the grid.
const pctOf = (arr, q) => { const s = Float32Array.from(arr).sort(); return s[Math.floor(q * (s.length - 1))]; };
const xsN = xs.subarray(0, n), zsN = zs.subarray(0, n);
let minX = pctOf(xsN, P.boundsPct) - P.boundsMargin, maxX = pctOf(xsN, 1 - P.boundsPct) + P.boundsMargin;
let minZ = pctOf(zsN, P.boundsPct) - P.boundsMargin, maxZ = pctOf(zsN, 1 - P.boundsPct) + P.boundsMargin;
minX = Math.floor(minX / P.cell) * P.cell; minZ = Math.floor(minZ / P.cell) * P.cell;
const W = Math.ceil((maxX - minX) / P.cell) + 1, H = Math.ceil((maxZ - minZ) / P.cell) + 1;
const cells = Array.from({ length: W * H }, () => []);
for (let i = 0; i < n; i++) {
    const gx = Math.floor((xs[i] - minX) / P.cell), gz = Math.floor((zs[i] - minZ) / P.cell);
    if (gx < 0 || gz < 0 || gx >= W || gz >= H) continue;
    cells[gz * W + gx].push(ys[i]);
}

// ---------- Floor + obstacle per cell ----------
const floor = new Float32Array(W * H).fill(NaN);
const blocked = new Uint8Array(W * H);
for (let c = 0; c < W * H; c++) {
    const a = cells[c].filter((y) => y >= P.floorSearch[0] && y <= P.floorSearch[1]).sort((p, q) => p - q);
    if (a.length < P.minFloorCount) { blocked[c] = 3; continue; }
    // Floor = densest 6 cm slab among the lowest splats (robust against stray splats below ground).
    let best = a[0], bestN = 0;
    const lowEnd = Math.min(a.length, Math.max(P.minFloorCount, Math.floor(a.length * 0.5)));
    for (let i = 0, j = 0; i < lowEnd; i++) {
        while (j < a.length && a[j] - a[i] < 0.06) j++;
        if (j - i > bestN) { bestN = j - i; best = a[i] + 0.03; }
    }
    floor[c] = best;
    const band = cells[c].filter((y) => y > best + P.bodyMin && y < best + P.bodyMax).length;
    if (band >= P.obstacleMinCount && band > bestN * P.obstacleDensity) blocked[c] = 1;
}

// ---------- Fill small holes ----------
// Cells with too few splats to find a floor (e.g. dark or shiny paving) would act as invisible
// pillars in the middle of a street. If most neighbours have a floor, take their median height.
let filled = 0;
for (let pass = 0; pass < P.holeFillPasses; pass++) {
    const fill = [];
    for (let c = 0; c < W * H; c++) {
        if (blocked[c] !== 3) continue;
        const cx = c % W, cz = (c / W) | 0, hs = [];
        for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
            const nx = cx + dx, nz = cz + dz;
            if ((dx || dz) && nx >= 0 && nz >= 0 && nx < W && nz < H && !blocked[nz * W + nx]) hs.push(floor[nz * W + nx]);
        }
        if (hs.length >= 5) fill.push([c, hs.sort((p, q) => p - q)[hs.length >> 1]]);
    }
    for (const [c, h] of fill) { blocked[c] = 0; floor[c] = h; filled++; }
}
console.log(`holes filled: ${filled}`);

// ---------- Capture quality filter ----------
const QW = Math.ceil(W * P.cell / P.qualityCell), QH = Math.ceil(H * P.cell / P.qualityCell);
const qSizes = Array.from({ length: QW * QH }, () => []);
for (let i = 0; i < n; i++) {
    if (ys[i] < -0.5 || ys[i] > 3) continue;
    const qx = Math.floor((xs[i] - minX) / P.qualityCell), qz = Math.floor((zs[i] - minZ) / P.qualityCell);
    if (qx < 0 || qz < 0 || qx >= QW || qz >= QH) continue;
    qSizes[qz * QW + qx].push(sizes[i]);
}
const qGood = qSizes.map((a) => {
    if (a.length < 20) return false;
    a.sort((p, q) => p - q);
    return a[a.length >> 1] < P.maxMedianSplatSize;
});
let lowQuality = 0;
for (let c = 0; c < W * H; c++) {
    if (blocked[c]) continue;
    const qx = Math.floor((c % W) * P.cell / P.qualityCell), qz = Math.floor(((c / W) | 0) * P.cell / P.qualityCell);
    if (!qGood[qz * QW + qx]) { blocked[c] = 2; lowQuality++; }
}
console.log(`cells removed for low capture quality: ${lowQuality}`);

// ---------- Keep only the area reachable from spawn ----------
const startX = Math.floor((+sx - minX) / P.cell), startZ = Math.floor((+sz - minZ) / P.cell);
let start = startZ * W + startX;
if (blocked[start]) {
    // find the nearest open cell
    let bestD = Infinity;
    for (let c = 0; c < W * H; c++) {
        if (blocked[c]) continue;
        const d = (c % W - startX) ** 2 + (Math.floor(c / W) - startZ) ** 2;
        if (d < bestD) { bestD = d; start = c; }
    }
}
const reach = new Uint8Array(W * H);
const queue = [start];
reach[start] = 1;
while (queue.length) {
    const c = queue.pop();
    const cx = c % W, cz = (c / W) | 0;
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = cx + dx, nz = cz + dz;
        if (nx < 0 || nz < 0 || nx >= W || nz >= H) continue;
        const nc = nz * W + nx;
        if (reach[nc] || blocked[nc]) continue;
        if (Math.abs(floor[nc] - floor[c]) > P.stepHeight) continue;
        reach[nc] = 1;
        queue.push(nc);
    }
}

// ---------- Output ----------
// Heights as int8 centimetres (-128 = blocked), base64 encoded: ~6x smaller than a JSON array.
const bytes = new Int8Array(W * H).fill(-128);
let walkable = 0;
for (let c = 0; c < W * H; c++) {
    if (!reach[c]) continue;
    bytes[c] = Math.max(-127, Math.min(127, Math.round(floor[c] * 100)));
    walkable++;
}
const heightsB64 = Buffer.from(bytes.buffer).toString('base64');
const sc = start % W, sr = (start / W) | 0;
const out = {
    generatedFrom: plyPath.split(/[\\/]/).pop(),
    params: P,
    cell: P.cell, minX: +minX.toFixed(3), minZ: +minZ.toFixed(3), W, H,
    spawn: [+(minX + (sc + 0.5) * P.cell).toFixed(2), +floor[start].toFixed(2), +(minZ + (sr + 0.5) * P.cell).toFixed(2)],
    heightsB64
};
fs.writeFileSync(outPath, JSON.stringify(out));
console.log(`grid ${W}×${H} (${P.cell} m), walkable cells: ${walkable} (${(walkable * P.cell * P.cell).toFixed(1)} m²)`);
console.log(`bounds x ${minX.toFixed(1)}..${(minX + W * P.cell).toFixed(1)}, z ${minZ.toFixed(1)}..${(minZ + H * P.cell).toFixed(1)}`);

// ASCII preview (every cell): . walkable, S spawn, # obstacle, q low capture quality,
// u open but not reachable from spawn, blank = no floor found
let txt = '';
for (let r = 0; r < H; r++) {
    let line = '';
    for (let c = 0; c < W; c++) {
        const i = r * W + c;
        line += i === start ? 'S' : reach[i] ? '.' : ['u', '#', 'q', ' '][blocked[i]];
    }
    txt += line + '\n';
}
fs.writeFileSync(new URL('./collision.preview.txt', import.meta.url), txt);
