// Benchmark mode (?bench): runs the same camera path with different scene/render options,
// one page load per option, and shows a results table at the end.
// Results are kept in localStorage between the page loads.

const KEY = 'gsBench';
export const VARIANTS = [
    { name: 'Original 5M splats, full resolution', q: '' },
    { name: 'Original 5M splats, 1.0x resolution', q: '&dpr=1' },
    { name: 'Original 5M splats, 0.75x resolution', q: '&dpr=0.75' },
    { name: 'Simplified 3M splats, full resolution', q: '&scene=assets/scene-3m.sog' },
    { name: 'Simplified 3M splats, 1.0x resolution', q: '&scene=assets/scene-3m.sog&dpr=1' },
    { name: 'Streamed LOD (never below 50%)', q: '&lod&lodmax=1' },
    { name: 'WebGPU renderer, 5M splats', q: '&webgpu' }
];

// Camera path: a few spots in the courtyards, turning around at each.
const PATH = [
    { p: [-4.5, -3.5], yaw: 120 },
    { p: [6, -18], yaw: -40 },
    { p: [13.7, -26.7], yaw: 140 },
    { p: [-1, -19], yaw: -70 }
];
const SECONDS_PER_SPOT = 4;

const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
const save = (s) => { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch { /* ignore */ } };

export async function runBench({ app, controller, metrics, params, streamed }) {
    let state = load();
    const idx = Number(params.get('bench')) || 0;
    if (idx === 0) state = { results: [] };
    if (!state) state = { results: [] };

    const status = document.createElement('div');
    status.id = 'bench-status';
    status.textContent = `Benchmark ${idx + 1}/${VARIANTS.length}: ${VARIANTS[idx].name} — please don't touch the mouse`;
    document.body.appendChild(status);

    document.getElementById('start').hidden = true;
    controller.fly = false;
    controller.enabled = false;
    // Let streaming and the first sorts settle.
    await sleep(streamed ? 8000 : 2500);

    const frames = [];
    let splats = 0;
    const onUpdate = (dt) => { frames.push(dt); };
    app.on('update', onUpdate);
    for (const spot of PATH) {
        controller.teleport([spot.p[0], 3, spot.p[1]], spot.yaw, 0);
        const t0 = performance.now();
        while (performance.now() - t0 < SECONDS_PER_SPOT * 1000) {
            controller.yaw += 1.5;            // keep turning, like a visitor looking around
            controller.applyCamera();
            await nextFrame();
        }
        splats = Math.max(splats, app.stats?.frame?.gsplats || 0);
    }
    app.off('update', onUpdate);

    const ft = frames.slice(5).filter((d) => d > 0 && d < 1);
    const avg = ft.reduce((a, b) => a + b, 0) / ft.length;
    const sorted = [...ft].sort((a, b) => b - a);
    const low1 = sorted.slice(0, Math.max(1, Math.floor(ft.length / 100)));
    const r = metrics.report();
    state.results[idx] = {
        name: VARIANTS[idx].name,
        avgFps: +(1 / avg).toFixed(1),
        low1PctFps: +(1 / (low1.reduce((a, b) => a + b, 0) / low1.length)).toFixed(1),
        splatsRendered: splats,
        resolution: `${app.graphicsDevice.width}x${app.graphicsDevice.height}`,
        gpu: r.gpu,
        loadMs: r.timeToInteractiveMs
    };
    save(state);

    if (idx + 1 < VARIANTS.length) {
        location.href = `${location.pathname}?bench=${idx + 1}${VARIANTS[idx + 1].q}`;
    } else {
        showResults(state.results);
    }
}

function showResults(results) {
    const el = document.createElement('div');
    el.id = 'bench-results';
    results = results.filter(Boolean);
    const rows = results.map((r) => `<tr><td>${r.name}</td><td><b>${r.avgFps}</b></td><td>${r.low1PctFps}</td><td>${(r.splatsRendered / 1e6).toFixed(1)}M</td><td>${r.resolution}</td></tr>`).join('');
    el.innerHTML = `<h2>Benchmark results</h2>
        <p>${results[0]?.gpu ?? ''}</p>
        <table><thead><tr><th>Option</th><th>Avg FPS</th><th>1% low</th><th>Splats</th><th>Render size</th></tr></thead><tbody>${rows}</tbody></table>
        <button id="bench-copy">Copy results</button> <button id="bench-again">Run again</button>`;
    document.body.appendChild(el);
    document.getElementById('bench-status')?.remove();
    el.querySelector('#bench-copy').onclick = async (e) => {
        try { await navigator.clipboard.writeText(JSON.stringify(results, null, 1)); e.target.textContent = 'Copied'; } catch { e.target.textContent = 'Copy failed'; }
    };
    el.querySelector('#bench-again').onclick = () => { location.href = `${location.pathname}?bench=0`; };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const nextFrame = () => new Promise((r) => requestAnimationFrame(() => r()));
