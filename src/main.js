import * as pc from 'playcanvas';
import { CONFIG } from './config.js';
import { FirstPersonController } from './controller.js';
import { Hotspots } from './hotspots.js';
import { Metrics } from './metrics.js';
import { QualityGovernor } from './governor.js';

const metrics = new Metrics();
const params = new URLSearchParams(location.search);
// Performance mode is decided in index.html before anything downloads.
const PERF = !!window.__perf?.on && !params.get('scene');
const EDIT = params.has('edit');          // collision editor (see src/editor.js)
const DEBUG = params.has('debug') || EDIT;

const $ = (id) => document.getElementById(id);
const ui = {
    loading: $('loading'), bar: $('progress-bar'), status: $('loading-status'),
    start: $('start'), startBtn: $('start-btn'), paused: $('paused'),
    perfToggle: $('perf-toggle'), perfNote: $('perf-note'),
    crosshair: $('crosshair'), help: $('help'),
    panel: $('panel'), panelImg: $('panel-img'), panelTitle: $('panel-title'), panelText: $('panel-text'), panelClose: $('panel-close'),
    metrics: $('metrics'), metricsBody: $('metrics-body'), metricsCopy: $('metrics-copy'),
    debug: $('debug')
};

// ---------- App ----------
const canvas = $('app');
// AppBase with only the systems we need (camera + gaussian splats) instead of pc.Application,
// so the bundler can drop the rest of the engine (physics, sound, animation, UI...).
const device = await pc.createGraphicsDevice(canvas, {
    deviceTypes: params.has('webgpu') ? ['webgpu', 'webgl2'] : ['webgl2'],
    antialias: false,
    alpha: false,
    powerPreference: 'high-performance'
});
// Cap the pixel ratio: splat rendering cost scales with pixel count, and 4K-class
// framebuffers on high-DPI laptops cost a lot of FPS for little visible gain.
device.maxPixelRatio = Math.min(window.devicePixelRatio, Number(params.get('dpr')) || 2);
const appOptions = new pc.AppOptions();
appOptions.graphicsDevice = device;
appOptions.mouse = new pc.Mouse(canvas);
appOptions.keyboard = new pc.Keyboard(window);
appOptions.componentSystems = [pc.CameraComponentSystem, pc.GSplatComponentSystem];
appOptions.resourceHandlers = [pc.TextureHandler, pc.GSplatHandler]; // SOG stores its data as WebP textures
const app = new pc.AppBase(canvas);
app.init(appOptions);
app.setCanvasFillMode(pc.FILLMODE_FILL_WINDOW);
app.setCanvasResolution(pc.RESOLUTION_AUTO);
window.addEventListener('resize', () => app.resizeCanvas());
app.start();

// Quality: distance-based LOD (full detail nearby) and gentle adaptive resolution.
// ?quality=max renders every splat at full detail at full resolution.
const maxDpr = Number(params.get('dpr')) || 2;
const governor = new QualityGovernor(app, PERF
    ? { perf: true, ...CONFIG.perf }
    : { maxDpr });
if (params.get('quality') === 'max') { governor.enabled = false; app.scene.gsplat.splatBudgetMode = pc.GSPLAT_BUDGET_TARGET; governor.budget = 0; governor.apply(); }

const camera = new pc.Entity('camera');
camera.addComponent('camera', {
    clearColor: new pc.Color(0.06, 0.06, 0.07),
    fov: 70,
    nearClip: 0.05,
    farClip: 300
});
app.root.addChild(camera);

// Collision grid generated from the capture (tools/gen-collision.mjs). Small file, loaded first.
const grid = await fetch(CONFIG.collisionUrl).then((r) => (r.ok ? r.json() : null)).then(decodeGrid).catch(() => null);
if (!grid) console.warn('Collision grid not found, using flat ground');

// Heights are stored as base64 int8 in centimetres (-128 = blocked) to keep the file small.
function decodeGrid(g) {
    if (!g || Array.isArray(g.heights)) return g;
    const bytes = Uint8Array.from(atob(g.heightsB64), (c) => c.charCodeAt(0));
    const heights = new Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
        const v = bytes[i] > 127 ? bytes[i] - 256 : bytes[i];
        heights[i] = v === -128 ? null : v / 100;
    }
    return { ...g, heights };
}
const controller = new FirstPersonController(app, camera, CONFIG, grid);
const hotspots = new Hotspots(camera, CONFIG.hotspots, { container: $('hotspots'), onOpen: openPanel });
hotspots.setVisible(false);

try {
    const dev = app.graphicsDevice;
    metrics.set('gpu', `${dev.unmaskedRenderer || dev.renderer || '?'} (${dev.deviceType})`);
} catch { /* not critical */ }

// ---------- Loading ----------
// Download with fetch so we can show real byte progress, then hand the data to PlayCanvas.
// A list of URLs is downloaded in parallel and joined in order (a scene split into parts).
async function download(urls, onProgress) {
    metrics.mark('downloadStart');
    const list = Array.isArray(urls) ? urls : [urls];
    const got = list.map(() => 0);
    const totals = list.map(() => 0);
    const report = () => onProgress(sum(got), totals.every(Boolean) ? sum(totals) : 0);
    const parts = await Promise.all(list.map(async (url, i) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} loading ${url}`);
        totals[i] = Number(res.headers.get('content-length')) || 0;
        const reader = res.body.getReader();
        const chunks = [];
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            got[i] += value.length;
            report();
        }
        return new Blob(chunks);
    }));
    metrics.mark('downloadEnd');
    metrics.set('downloadBytes', sum(got));
    return new Blob(parts);
}
const sum = (a) => a.reduce((x, y) => x + y, 0);

function setProgress(fraction, text) {
    ui.bar.style.width = `${Math.round(fraction * 100)}%`;
    ui.status.textContent = text;
}

// ?scene=<url> loads a different scene file, e.g. ?scene=https://example.com/other.sog.
if (PERF) CONFIG.lod = CONFIG.perf.lod;
if (params.has('lod') || PERF) { CONFIG.sceneUrl = CONFIG.lodSceneUrl; CONFIG.sceneFilename = 'lod-meta.json'; }
if (params.get('scene')) { CONFIG.sceneUrl = params.get('scene'); CONFIG.sceneFilename = CONFIG.sceneUrl.split('/').pop(); CONFIG.sceneParts = null; }
const streamed = CONFIG.sceneUrl.endsWith('lod-meta.json');

async function loadScene() {
    let asset;
    if (streamed) {
        // Streamed LOD scene: the engine downloads only the chunks needed for the current view,
        // coarse levels first, so the first image appears long before the full scene is loaded.
        metrics.mark('downloadStart');
        const watch = watchStreaming(CONFIG.sceneUrl.replace(/[^/]+$/, ''));
        asset = new pc.Asset('scene', 'gsplat', { url: CONFIG.sceneUrl });
        app.assets.add(asset);
        await loadAsset(asset);
        metrics.mark('sceneDecoded');
        // Progressive start: show the coarser levels first (a few MB), then switch to full detail,
        // which streams in while the visitor reads the start screen.
        const splat = addSplatEntity(asset);
        splat.gsplat.lodRangeMin = CONFIG.firstViewLod;
        await watch.settled((f) => setProgress(0.1 + f * 0.85, 'Loading…'));
        metrics.mark('downloadEnd');
        metrics.set('downloadBytes', watch.bytes());
        metrics.set('firstViewMB', +(watch.bytes() / 1048576).toFixed(1));
        watch.keepCounting(metrics);
        splat.gsplat.lodRangeMin = PERF ? CONFIG.perf.lodRangeMin : 0;
    } else {
        const blob = await download(CONFIG.sceneParts || CONFIG.sceneUrl, (got, total) => {
            setProgress(total ? (got / total) * 0.9 : 0, 'Loading…');
        });
        setProgress(0.92, 'Loading…');
        const blobUrl = URL.createObjectURL(blob);
        asset = new pc.Asset('scene', 'gsplat', { url: blobUrl, filename: CONFIG.sceneFilename });
        app.assets.add(asset);
        await loadAsset(asset);
        URL.revokeObjectURL(blobUrl);
        metrics.mark('sceneDecoded');
        addSplatEntity(asset);
    }

    const n = asset.resource?.numSplats ?? asset.resource?.gsplatData?.numSplats;
    if (n) metrics.set('splatCount', n);

    // Wait for a couple of rendered frames so the splats have been sorted and drawn.
    await waitFrames(3);
    metrics.mark('firstImage');
    setProgress(1, 'Loading…');
    metrics.set('resolution', `${canvas.width}×${canvas.height}`);
}

function loadAsset(asset) {
    return new Promise((resolve, reject) => {
        asset.once('load', resolve);
        asset.once('error', reject);
        app.assets.load(asset);
    });
}

function addSplatEntity(asset) {
    const splat = new pc.Entity('scene');
    splat.addComponent('gsplat', { asset, ...CONFIG.lod });
    if (params.has('lodmax')) splat.gsplat.lodRangeMax = Number(params.get('lodmax'));
    splat.setLocalEulerAngles(...CONFIG.sceneEuler);
    app.root.addChild(splat);
    return splat;
}

// Tracks the streamed chunk downloads (via Resource Timing) to drive the loading bar and metrics.
function watchStreaming(prefix) {
    const base = new URL(prefix, location.href).href;
    let count = 0, bytes = 0, last = performance.now(), sink = null;
    const obs = new PerformanceObserver((list) => {
        for (const e of list.getEntries()) {
            if (!e.name.startsWith(base)) continue;
            count++;
            bytes += e.transferSize || e.encodedBodySize || 0;
            last = performance.now();
            if (sink) sink.set('downloadBytes', bytes);
        }
    });
    obs.observe({ type: 'resource', buffered: true });
    return {
        bytes: () => bytes,
        keepCounting: (m) => { sink = m; },
        settled: (onProgress) => new Promise((resolve) => {
            const t0 = performance.now();
            const iv = setInterval(() => {
                const now = performance.now();
                onProgress(Math.min(1, count / 12)); // the coarse first view needs about a dozen files
                const quiet = now - last > 400 && count > 2;
                if (quiet || now - t0 > 60000) { clearInterval(iv); onProgress(1); resolve(); }
            }, 100);
        })
    };
}

function waitFrames(n) {
    return new Promise((resolve) => {
        let count = 0;
        const tick = () => { if (++count >= n) { app.off('frameend', tick); resolve(); } };
        app.on('frameend', tick);
    });
}

// ---------- Input & UI state ----------
let started = false;
let panelOpen = false;

function locked() { return document.pointerLockElement === canvas; }

function refreshState() {
    if (EDIT) {
        // The editor drives the camera with right-drag instead of pointer lock.
        controller.enabled = !panelOpen;
        ui.paused.hidden = true;
        ui.crosshair.hidden = true;
        return;
    }
    controller.enabled = started && locked() && !panelOpen;
    ui.paused.hidden = !started || locked() || panelOpen;
    ui.crosshair.hidden = !controller.enabled;
    document.body.classList.toggle('walking', controller.enabled);
}

function requestLock() {
    const p = canvas.requestPointerLock?.();
    if (p?.catch) p.catch(() => {});
}

document.addEventListener('pointerlockchange', refreshState);
document.addEventListener('mousemove', (e) => {
    if (locked()) controller.onMouseMove(e.movementX, e.movementY);
});

canvas.addEventListener('click', () => {
    if (EDIT || !started || panelOpen) return;
    if (locked()) hotspots.activateAimed();
    else requestLock();
});
ui.paused.addEventListener('click', () => requestLock());

// Performance mode switch on the start screen. The scene differs between modes, so the page
// reloads (the files are cached, so this is quick). The choice is remembered on this browser.
ui.perfToggle.checked = PERF;
if (PERF && window.__perf?.source === 'auto') ui.perfNote.textContent = 'Turned on for your graphics. Untick for full detail.';
ui.perfToggle.addEventListener('change', () => {
    try { localStorage.setItem('gsPerf', ui.perfToggle.checked ? '1' : '0'); } catch { /* storage blocked */ }
    const url = new URL(location.href);
    url.searchParams.delete('perf');
    location.replace(url);
});
// In full mode, if the frame rate behind the start screen is low, suggest performance mode.
function suggestPerfIfSlow() {
    if (PERF || EDIT || params.has('bench')) return;
    let frames = 0, time = 0;
    const onUpdate = (dt) => {
        if (document.hidden || dt > 0.5) return;
        frames++; time += dt;
        if (time < 3) return;
        app.off('update', onUpdate);
        if (frames / time < 25 && !started) {
            ui.perfNote.textContent = 'Running slowly on this computer? Turn this on for smoother movement.';
            ui.perfNote.classList.add('warn');
        }
    };
    app.on('update', onUpdate);
}

ui.startBtn.addEventListener('click', () => {
    started = true;
    ui.start.hidden = true;
    ui.help.hidden = false;
    hotspots.setVisible(true);
    requestLock();
    refreshState();
    setTimeout(() => ui.help.classList.add('faded'), 6000);
});

function openPanel(h) {
    panelOpen = true;
    ui.panelImg.src = h.image;
    ui.panelImg.alt = h.title;
    ui.panelTitle.textContent = h.title;
    ui.panelText.textContent = h.text;
    ui.panel.hidden = false;
    if (locked()) document.exitPointerLock();
    refreshState();
    ui.panelClose.focus();
}

function closePanel() {
    if (!panelOpen) return;
    panelOpen = false;
    ui.panel.hidden = true;
    requestLock();  // the close click is a user gesture, so we can re-lock straight away
    refreshState();
}
ui.panelClose.addEventListener('click', closePanel);
ui.panel.addEventListener('click', (e) => { if (e.target === ui.panel) closePanel(); });

window.addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && panelOpen) closePanel();
    if (e.code === 'KeyM') toggleMetrics();
    if (!DEBUG) return;
    if (e.code === 'KeyF') { controller.fly = !controller.fly; }
    if (e.code === 'KeyC') { showColliders = !showColliders; }
    if (e.code === 'KeyP') logPosition();
});

// ---------- Metrics panel ----------
function toggleMetrics() {
    ui.metrics.hidden = !ui.metrics.hidden;
    renderMetrics();
}
function renderMetrics() {
    if (ui.metrics.hidden) return;
    const r = metrics.report();
    ui.metricsBody.textContent = Object.entries(r)
        .filter(([k]) => k !== 'userAgent')
        .map(([k, v]) => `${k}: ${v}`)
        .join('\n');
}
ui.metricsCopy.addEventListener('click', async () => {
    const json = JSON.stringify(metrics.report(), null, 2);
    console.log(json);
    try { await navigator.clipboard.writeText(json); ui.metricsCopy.textContent = 'Copied'; } catch { ui.metricsCopy.textContent = 'See console'; }
    setTimeout(() => (ui.metricsCopy.textContent = 'Copy results'), 1500);
});
setInterval(renderMetrics, 500);

// ---------- Debug helpers ----------
let showColliders = false;
function logPosition() {
    const f = controller.feet;
    const out = {
        feet: [+f.x.toFixed(2), +f.y.toFixed(2), +f.z.toFixed(2)],
        yaw: +controller.yaw.toFixed(1),
        pitch: +controller.pitch.toFixed(1),
        lookingAt: lookPoint(3)
    };
    console.log(JSON.stringify(out));
    navigator.clipboard?.writeText(JSON.stringify(out)).catch(() => {});
}
function lookPoint(dist) {
    const p = camera.getPosition().clone().add(camera.forward.clone().mulScalar(dist));
    return [+p.x.toFixed(2), +p.y.toFixed(2), +p.z.toFixed(2)];
}
if (DEBUG) {
    ui.debug.hidden = false;
    controller.fly = true;
}
let editor = null;
if (EDIT) {
    const { CollisionEditor } = await import('./editor.js');
    editor = new CollisionEditor(app, camera, controller, canvas);
    ui.debug.hidden = true; // the editor has its own panel
}

// ---------- Frame loop ----------
app.on('update', (dt) => {
    controller.moving = false;
    controller.update(dt);
    hotspots.update();
    metrics.frame(dt, controller.enabled && controller.moving);
    governor.update(dt);
    metrics.set('quality', governor.state());
    if (editor) editor.update();
    else if (DEBUG) {
        if (showColliders) controller.drawDebug();
        const f = controller.feet;
        ui.debug.textContent = `DEBUG  fly:${controller.fly ? 'on' : 'off'} (F)  colliders (C)  log pos (P)\n` +
            `feet ${f.x.toFixed(2)}, ${f.y.toFixed(2)}, ${f.z.toFixed(2)}  yaw ${controller.yaw.toFixed(0)}  pitch ${controller.pitch.toFixed(0)}`;
    }
});

// ---------- Go ----------
loadScene()
    .then(() => {
        ui.loading.classList.add('done');
        setTimeout(() => (ui.loading.hidden = true), 400);
        if (EDIT) started = true; // hotspot markers stay hidden so they don't catch paint clicks
        else { ui.start.hidden = false; suggestPerfIfSlow(); }
        metrics.mark('interactive');
        refreshState();
        if (params.has('bench')) {
            import('./bench.js').then(({ runBench }) => runBench({ app, controller, metrics, params, streamed }));
        }
    })
    .catch((err) => {
        console.error(err);
        ui.status.textContent = `Could not load the scene: ${err.message}`;
        ui.loading.classList.add('error');
    });

// Expose for debugging in the console.
window.__app = { app, controller, metrics, CONFIG, editor, governor };
