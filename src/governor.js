// Quality settings for the streamed splat scene, plus a gentle adaptive resolution.
//
// Detail: LOD levels are chosen by distance only ("limit" budget mode), so everything near the
// visitor always renders at full detail. Coarser levels are used only far away, where they look
// the same. The splat budget is a safety cap, not a target.
//
// Resolution: if the frame rate stays below the target, the render resolution is lowered in small
// steps, but never below the screen's native resolution (1 CSS pixel = 1 rendered pixel), so the
// image never gets visibly blurry. It's raised again when there's headroom.
//
// Performance mode (opts.perf) is the exception: resolution may drop below native, between
// minScale and maxScale of the screen's pixel density, to keep integrated graphics smooth.

import * as pc from 'playcanvas';

export class QualityGovernor {
    constructor(app, opts) {
        this.app = app;
        this.o = {
            targetFps: 50,
            headroomFps: 65,
            splatBudget: 4_000_000, // cap only; distance-based LOD normally uses less
            minDpr: 1.0,
            maxDpr: 2,
            ...opts
        };
        this.budget = this.o.splatBudget;
        const native = window.devicePixelRatio;
        if (this.o.perf) {
            this.maxDpr = native * this.o.maxScale;
            this.minDpr = native * this.o.minScale;
            this.dpr = +(native * this.o.startScale).toFixed(2);
        } else {
            this.maxDpr = Math.min(native, this.o.maxDpr);
            // Never render below the screen's own pixel density: only extra supersampling is adaptive.
            this.minDpr = Math.min(this.maxDpr, Math.max(this.o.minDpr, native));
            this.dpr = this.maxDpr;
        }
        this.enabled = true;
        this._frames = 0;
        this._time = 0;
        this._settle = 0;
        const gs = app.scene.gsplat;
        if (gs) gs.splatBudgetMode = pc.GSPLAT_BUDGET_LIMIT;
        this.apply();
    }

    apply() {
        const gs = this.app.scene.gsplat;
        if (gs) gs.splatBudget = Math.round(this.budget);
        const dev = this.app.graphicsDevice;
        if (Math.abs(dev.maxPixelRatio - this.dpr) > 0.01) {
            dev.maxPixelRatio = this.dpr;
            this.app.resizeCanvas();
        }
    }

    // Call every frame with the frame time in seconds.
    update(dt) {
        if (!this.enabled || dt <= 0 || dt > 0.5 || document.hidden) return;
        this._frames++;
        this._time += dt;
        if (this._time < 1) return;
        const fps = this._frames / this._time;
        this._frames = 0;
        this._time = 0;
        if (this._settle > 0) { this._settle--; return; }
        let next = this.dpr;
        if (fps < this.o.targetFps) next = Math.max(this.minDpr, +(this.dpr - 0.05).toFixed(2));
        else if (fps > this.o.headroomFps) next = Math.min(this.maxDpr, +(this.dpr + 0.05).toFixed(2));
        if (next === this.dpr) return;
        this.dpr = next;
        this._settle = 1;
        this.apply();
    }

    state() {
        return { performanceMode: !!this.o.perf, splatBudgetCap: Math.round(this.budget), renderScale: this.dpr };
    }
}
