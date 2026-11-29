// Collects the numbers the client asked for:
//  - original and optimized file size (download size measured at runtime)
//  - time until first scene image, time until interactive
//  - average FPS during navigation (only frames where the user is moving or looking)
//  - JS heap memory (Chrome only) and peak
// Times are measured from the start of page navigation (performance.now() origin).

export class Metrics {
    constructor() {
        this.marks = {};
        this.navFrames = 0;
        this.navTime = 0;
        this.minFps = Infinity;
        this._fpsWindow = [];
        this.peakHeap = 0;
        this.info = {};
    }

    mark(name) {
        if (this.marks[name] === undefined) this.marks[name] = performance.now();
    }

    set(key, value) { this.info[key] = value; }

    frame(dt, moving) {
        if (moving && dt > 0 && dt < 0.5) {
            this.navFrames++;
            this.navTime += dt;
            this._fpsWindow.push(dt);
            if (this._fpsWindow.length > 30) this._fpsWindow.shift();
            if (this._fpsWindow.length === 30) {
                const avg = this._fpsWindow.reduce((a, b) => a + b, 0) / 30;
                this.minFps = Math.min(this.minFps, 1 / avg);
            }
        }
        const heap = this.heapMB();
        if (heap) this.peakHeap = Math.max(this.peakHeap, heap);
    }

    heapMB() {
        const m = performance.memory;
        return m ? m.usedJSHeapSize / 1048576 : null;
    }

    report() {
        const ms = (k) => (this.marks[k] !== undefined ? Math.round(this.marks[k]) : null);
        const conn = navigator.connection;
        return {
            downloadSizeMB: this.info.downloadBytes ? +(this.info.downloadBytes / 1048576).toFixed(1) : null,
            firstViewDownloadMB: this.info.firstViewMB ?? null,
            splatCount: this.info.splatCount ?? null,
            downloadMs: ms('downloadEnd') !== null ? ms('downloadEnd') - ms('downloadStart') : null,
            decodeMs: ms('sceneDecoded') !== null && ms('sceneDecoded') >= ms('downloadEnd') ? ms('sceneDecoded') - ms('downloadEnd') : null,
            timeToFirstImageMs: ms('firstImage'),
            timeToInteractiveMs: ms('interactive'),
            avgFpsWhileNavigating: this.navTime > 0 ? +(this.navFrames / this.navTime).toFixed(1) : null,
            worst30FrameFps: Number.isFinite(this.minFps) ? +this.minFps.toFixed(1) : null,
            navigationSeconds: +this.navTime.toFixed(1),
            jsHeapMB: this.heapMB() !== null ? +this.heapMB().toFixed(0) : 'n/a (Chrome only)',
            peakJsHeapMB: this.peakHeap ? +this.peakHeap.toFixed(0) : 'n/a (Chrome only)',
            gpu: this.info.gpu ?? null,
            renderResolution: this.info.resolution ?? null,
            adaptiveQuality: this.info.quality ?? null,
            devicePixelRatio: window.devicePixelRatio,
            network: conn ? `${conn.effectiveType ?? '?'}, ~${conn.downlink ?? '?'} Mbps (browser estimate)` : 'n/a',
            userAgent: navigator.userAgent
        };
    }
}
