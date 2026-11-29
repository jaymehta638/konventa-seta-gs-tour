// Adaptive quality: keeps the frame rate smooth on weaker GPUs without lowering quality on
// strong ones. Every second it looks at the average frame time and adjusts, in this order:
//   1. the splat budget (how many splats the LOD system may render; distant areas lose detail first)
//   2. the render resolution (only if the budget is already at its minimum)
// and raises them again when there's headroom. Changes are gradual, so they're hard to notice.

export class QualityGovernor {
    constructor(app, opts) {
        this.app = app;
        this.o = {
            targetFps: 55,      // aim for this or better
            headroomFps: 70,    // above this, raise quality again
            minBudget: 700_000,
            maxBudget: 3_000_000,
            minDpr: 0.6,
            maxDpr: 1.5,
            ...opts
        };
        this.budget = this.o.startBudget ?? 1_500_000;
        this.dpr = Math.min(window.devicePixelRatio, this.o.maxDpr);
        this.enabled = true;
        this._t = 0;
        this._frames = 0;
        this._time = 0;
        this._settle = 0;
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
        if (this._settle > 0) { this._settle--; return; } // let the last change take effect
        const o = this.o;
        if (fps < o.targetFps) {
            const k = Math.max(0.6, fps / o.targetFps); // bigger step when far below target
            if (this.budget > o.minBudget) this.budget = Math.max(o.minBudget, this.budget * k);
            else if (this.dpr > o.minDpr) this.dpr = Math.max(o.minDpr, +(this.dpr - 0.1).toFixed(2));
            else return;
        } else if (fps > o.headroomFps) {
            const maxDpr = Math.min(window.devicePixelRatio, o.maxDpr);
            if (this.dpr < maxDpr) this.dpr = Math.min(maxDpr, +(this.dpr + 0.1).toFixed(2));
            else if (this.budget < o.maxBudget) this.budget = Math.min(o.maxBudget, this.budget * 1.15);
            else return;
        } else {
            return;
        }
        this._settle = 1;
        this.apply();
    }

    state() {
        return { splatBudget: Math.round(this.budget), renderScale: this.dpr };
    }
}
