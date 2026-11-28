import * as pc from 'playcanvas';

// Collision editor (open the tour with ?edit while running `npm run dev`).
// Shows the walkable grid on top of the scene and lets you paint it:
//   green hatching = walkable floor, yellow line = edge of the walkable area, red = blocked.
// Ctrl+S saves straight into public/assets/collision.json through the dev server.

const HELP = `COLLISION EDITOR
Right mouse drag   look around
W A S D / Q E      move / down, up (Shift = faster)
F                  fly <-> walk test
Left mouse drag    paint
1 / 2              paint walkable / blocked
[  ]               brush size
Ctrl+Z             undo
Ctrl+S             save`;

export class CollisionEditor {
    constructor(app, camera, controller, canvas) {
        this.app = app;
        this.camera = camera;
        this.ctl = controller;
        this.canvas = canvas;
        this.g = controller.grid;
        this.mode = 'walk';      // 'walk' | 'block'
        this.radius = 0.3;       // brush radius in metres
        this.mouse = null;       // {x, y} in CSS pixels, or null when outside the canvas
        this.hit = null;         // pc.Vec3 on the floor under the mouse
        this.painting = false;
        this.looking = false;
        this.stroke = null;      // Map(cellIndex -> previous value) for undo
        this.undoStack = [];
        this.unsaved = 0;
        this.status = '';

        this.colors = {
            walk: new pc.Color(0.25, 0.9, 0.35, 1),
            edge: new pc.Color(1, 0.85, 0.2, 1),
            block: new pc.Color(1, 0.25, 0.2, 1),
            brushWalk: new pc.Color(0.3, 1, 0.4, 1),
            brushBlock: new pc.Color(1, 0.35, 0.3, 1)
        };
        this._a = new pc.Vec3();
        this._b = new pc.Vec3();

        this.hud = document.createElement('pre');
        this.hud.id = 'editor-hud';
        document.body.appendChild(this.hud);

        if (!this.g) {
            this.hud.textContent = 'No collision grid loaded (public/assets/collision.json).';
            return;
        }
        this.bindInput();
        this.renderHud();
    }

    // ---------- Grid helpers ----------
    cellAt(x, z) {
        const g = this.g;
        const cx = Math.floor((x - g.minX) / g.cell), cz = Math.floor((z - g.minZ) / g.cell);
        return (cx < 0 || cz < 0 || cx >= g.W || cz >= g.H) ? -1 : cz * g.W + cx;
    }

    // Median height of walkable cells within `n` cells of c, or null.
    neighbourHeight(c, n = 3) {
        const g = this.g, cx = c % g.W, cz = (c / g.W) | 0, hs = [];
        for (let dz = -n; dz <= n; dz++) for (let dx = -n; dx <= n; dx++) {
            const x = cx + dx, z = cz + dz;
            if (x < 0 || z < 0 || x >= g.W || z >= g.H) continue;
            const h = g.heights[z * g.W + x];
            if (h !== null) hs.push(h);
        }
        if (!hs.length) return null;
        hs.sort((a, b) => a - b);
        return hs[hs.length >> 1];
    }

    // Reference floor height around the camera, used where the grid has no height.
    refHeight() {
        const p = this.camera.getPosition();
        const c = this.cellAt(p.x, p.z);
        const h = c >= 0 ? this.neighbourHeight(c, 15) : null;
        return h ?? 0;
    }

    // Ray from the camera through the mouse, marched until it reaches the floor.
    pick() {
        if (!this.mouse) return null;
        const cam = this.camera.camera;
        const o = this.camera.getPosition().clone();
        const far = cam.screenToWorld(this.mouse.x, this.mouse.y, 1, new pc.Vec3());
        const d = far.sub(o).normalize();
        if (d.y > -0.01) return null; // looking at or above the horizon
        const ref = this.refHeight();
        const p = new pc.Vec3();
        for (let t = 0.2; t < 40; t += 0.05) {
            p.copy(d).mulScalar(t).add(o);
            const c = this.cellAt(p.x, p.z);
            const h = c >= 0 && this.g.heights[c] !== null ? this.g.heights[c] : ref;
            if (p.y <= h) { p.y = h; return p; }
        }
        return null;
    }

    // ---------- Painting ----------
    paint(at) {
        const g = this.g, r = this.radius;
        const x0 = Math.floor((at.x - r - g.minX) / g.cell), x1 = Math.floor((at.x + r - g.minX) / g.cell);
        const z0 = Math.floor((at.z - r - g.minZ) / g.cell), z1 = Math.floor((at.z + r - g.minZ) / g.cell);
        for (let cz = z0; cz <= z1; cz++) for (let cx = x0; cx <= x1; cx++) {
            if (cx < 0 || cz < 0 || cx >= g.W || cz >= g.H) continue;
            const mx = g.minX + (cx + 0.5) * g.cell - at.x, mz = g.minZ + (cz + 0.5) * g.cell - at.z;
            if (mx * mx + mz * mz > r * r + g.cell * g.cell * 0.25) continue;
            const c = cz * g.W + cx, old = g.heights[c];
            let next;
            if (this.mode === 'block') next = null;
            else next = old !== null ? old : (this.neighbourHeight(c) ?? +at.y.toFixed(2));
            if (next === old) continue;
            if (!this.stroke.has(c)) this.stroke.set(c, old);
            g.heights[c] = next;
        }
    }

    undo() {
        const s = this.undoStack.pop();
        if (!s) { this.flash('Nothing to undo'); return; }
        for (const [c, v] of s) this.g.heights[c] = v;
        this.unsaved = Math.max(0, this.unsaved - 1);
        this.flash('Undone');
    }

    // ---------- Save ----------
    encode() {
        const g = this.g;
        const bytes = new Int8Array(g.W * g.H);
        let walkable = 0;
        for (let i = 0; i < bytes.length; i++) {
            const h = g.heights[i];
            if (h === null) { bytes[i] = -128; continue; }
            bytes[i] = Math.max(-127, Math.min(127, Math.round(h * 100)));
            walkable++;
        }
        let bin = '';
        const u8 = new Uint8Array(bytes.buffer);
        for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode(...u8.subarray(i, i + 0x8000));
        const { heights, ...rest } = g;
        return { json: JSON.stringify({ ...rest, heightsB64: btoa(bin), editedManually: true }), walkable };
    }

    async save() {
        const { json, walkable } = this.encode();
        try {
            const res = await fetch('/__save-collision', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: json });
            if (!res.ok) throw new Error(await res.text());
            this.unsaved = 0;
            this.flash(`Saved to public/assets/collision.json (${(walkable * this.g.cell * this.g.cell).toFixed(0)} m² walkable)`);
        } catch (err) {
            // Not running the dev server: download the file instead.
            const a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([json], { type: 'application/json' }));
            a.download = 'collision.json';
            a.click();
            this.flash('Dev server not available, downloaded collision.json instead. Put it in public/assets/.');
        }
    }

    flash(msg) {
        this.status = msg;
        clearTimeout(this._flashT);
        this._flashT = setTimeout(() => { this.status = ''; this.renderHud(); }, 4000);
        this.renderHud();
    }

    renderHud() {
        const mode = this.mode === 'walk' ? 'WALKABLE (green)' : 'BLOCKED (red)';
        this.hud.textContent = `${HELP}\n\nPaint: ${mode}   Brush: ${(this.radius * 2).toFixed(1)} m   ${this.ctl.fly ? 'Flying' : 'Walk test'}\n` +
            `${this.unsaved ? `${this.unsaved} unsaved change(s)` : 'No unsaved changes'}${this.status ? `\n${this.status}` : ''}`;
        this.hud.classList.toggle('dirty', this.unsaved > 0);
    }

    // ---------- Input ----------
    bindInput() {
        const cv = this.canvas;
        cv.addEventListener('contextmenu', (e) => e.preventDefault());
        cv.addEventListener('mousemove', (e) => {
            this.mouse = { x: e.offsetX, y: e.offsetY };
            if (this.looking) this.ctl.onMouseMove(e.movementX, e.movementY);
        });
        cv.addEventListener('mouseleave', () => { this.mouse = null; });
        cv.addEventListener('mousedown', (e) => {
            this.mouse = { x: e.offsetX, y: e.offsetY };
            if (e.button === 2) { this.looking = true; return; }
            if (e.button === 0) {
                this.painting = true;
                this.stroke = new Map();
                const h = this.pick();
                if (h) this.paint(h);
            }
        });
        window.addEventListener('mouseup', (e) => {
            if (e.button === 2) this.looking = false;
            if (e.button === 0 && this.painting) {
                this.painting = false;
                if (this.stroke?.size) { this.undoStack.push(this.stroke); this.unsaved++; this.renderHud(); }
                this.stroke = null;
            }
        });
        window.addEventListener('keydown', (e) => {
            if ((e.ctrlKey || e.metaKey) && e.code === 'KeyS') { e.preventDefault(); this.save(); return; }
            if ((e.ctrlKey || e.metaKey) && e.code === 'KeyZ') { e.preventDefault(); this.undo(); return; }
            if (e.code === 'Digit1') this.mode = 'walk';
            else if (e.code === 'Digit2') this.mode = 'block';
            else if (e.code === 'BracketLeft') this.radius = Math.max(0.1, +(this.radius - 0.1).toFixed(1));
            else if (e.code === 'BracketRight') this.radius = Math.min(3, +(this.radius + 0.1).toFixed(1));
            else if (e.code === 'KeyF') setTimeout(() => this.renderHud(), 0); // fly toggled in main.js
            else return;
            this.renderHud();
        });
        window.addEventListener('beforeunload', (e) => { if (this.unsaved) { e.preventDefault(); e.returnValue = ''; } });
    }

    // ---------- Per frame ----------
    update() {
        if (!this.g) return;
        this.hit = this.pick();
        if (this.painting && this.hit) {
            // Fill the gap since the last frame so fast strokes stay continuous.
            const last = this._lastPaint;
            if (last) {
                const d = last.distance(this.hit), steps = Math.min(200, Math.ceil(d / Math.max(0.05, this.radius / 2)));
                for (let i = 1; i < steps; i++) this.paint(new pc.Vec3().lerp(last, this.hit, i / steps));
            }
            this.paint(this.hit);
            this._lastPaint = this.hit.clone();
        } else {
            this._lastPaint = null;
        }
        this.draw();
    }

    draw() {
        const g = this.g, H = (cx, cz) => (cx < 0 || cz < 0 || cx >= g.W || cz >= g.H) ? null : g.heights[cz * g.W + cx];
        const centre = this.hit || this.camera.getPosition();
        const range = 9, ref = this.refHeight();
        const x0 = Math.max(0, Math.floor((centre.x - range - g.minX) / g.cell)), x1 = Math.min(g.W - 1, Math.floor((centre.x + range - g.minX) / g.cell));
        const z0 = Math.max(0, Math.floor((centre.z - range - g.minZ) / g.cell)), z1 = Math.min(g.H - 1, Math.floor((centre.z + range - g.minZ) / g.cell));
        const walk = [], edge = [], block = [];
        const V = (x, y, z) => new pc.Vec3(x, y, z);
        for (let cz = z0; cz <= z1; cz++) {
            for (let cx = x0; cx <= x1; cx++) {
                const xa = g.minX + cx * g.cell, za = g.minZ + cz * g.cell, xb = xa + g.cell, zb = za + g.cell;
                const dx = xa + g.cell / 2 - centre.x, dz = za + g.cell / 2 - centre.z;
                if (dx * dx + dz * dz > range * range) continue;
                const h = H(cx, cz);
                if (h === null) {
                    // Only draw blocked cells near walkable ones, so walls and edges read clearly.
                    let near = false;
                    for (let k = -2; k <= 2 && !near; k++) for (let j = -2; j <= 2 && !near; j++) if (H(cx + j, cz + k) !== null) near = true;
                    if (!near) continue;
                    const nh = this.neighbourHeight(cz * g.W + cx, 2) ?? ref;
                    block.push(V(xa, nh + 0.03, zb), V(xb, nh + 0.03, za));
                    continue;
                }
                const y = h + 0.03;
                walk.push(V(xa, y, za), V(xb, y, zb));
                if (H(cx - 1, cz) === null) edge.push(V(xa, y, za), V(xa, y, zb));
                if (H(cx + 1, cz) === null) edge.push(V(xb, y, za), V(xb, y, zb));
                if (H(cx, cz - 1) === null) edge.push(V(xa, y, za), V(xb, y, za));
                if (H(cx, cz + 1) === null) edge.push(V(xa, y, zb), V(xb, y, zb));
            }
        }
        if (walk.length) this.app.drawLines(walk, this.colors.walk, false);
        if (block.length) this.app.drawLines(block, this.colors.block, false);
        if (edge.length) this.app.drawLines(edge, this.colors.edge, false);

        if (this.hit) {
            const pts = [], n = 32, r = this.radius;
            for (let i = 0; i < n; i++) {
                const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
                pts.push(V(this.hit.x + Math.cos(a0) * r, this.hit.y + 0.05, this.hit.z + Math.sin(a0) * r),
                    V(this.hit.x + Math.cos(a1) * r, this.hit.y + 0.05, this.hit.z + Math.sin(a1) * r));
            }
            this.app.drawLines(pts, this.mode === 'walk' ? this.colors.brushWalk : this.colors.brushBlock, false);
        }
    }
}
