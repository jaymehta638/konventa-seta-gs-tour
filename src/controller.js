import * as pc from 'playcanvas';

// First-person walking controller with gravity and collision.
// Gaussian splats have no geometry, so collision uses an invisible proxy:
//  - a walkable height grid generated from the capture (tools/gen-collision.mjs):
//    each cell has a floor height, or null if it's blocked / not accessible
//  - optional extra boxes from config (floors / walls) for manual fixes
// This avoids a full physics engine (ammo.js is ~1.5 MB), which keeps the download small.

const toBox = b => ({ min: new pc.Vec3(...b.min), max: new pc.Vec3(...b.max) });

export class FirstPersonController {
    constructor(app, camera, config, grid = null) {
        this.app = app;
        this.camera = camera;
        this.cfg = config;
        this.grid = grid;
        this.floors = config.floors.map(toBox);
        this.walls = config.walls.map(toBox);

        this.feet = new pc.Vec3(...config.spawn.position);
        this.camY = null; // smoothed camera height
        this.yaw = config.spawn.yaw;
        this.pitch = config.spawn.pitch;
        this.vy = 0;
        this.grounded = false;

        this.enabled = false;   // input enabled (pointer locked, no panel open)
        this.fly = false;       // debug noclip
        this.moving = false;    // used for FPS-during-navigation metrics

        this._fwd = new pc.Vec3();
        this._right = new pc.Vec3();

        // Without a grid or floors configured, fall back to a flat ground at spawn height.
        if (!this.grid && this.floors.length === 0) {
            const y = this.feet.y;
            this.floors.push({ min: new pc.Vec3(-1e4, y - 1, -1e4), max: new pc.Vec3(1e4, y, 1e4) });
        }
        this.feet.y = this.groundAt(this.feet.x, this.feet.z, this.feet.y + 1) ?? this.feet.y;
        this.applyCamera();
    }

    onMouseMove(dx, dy) {
        if (!this.enabled) return;
        const s = this.cfg.mouseSensitivity;
        this.yaw -= dx * s;
        this.pitch = pc.math.clamp(this.pitch - dy * s, -85, 85);
        this.applyCamera();
        this.moving = true;
    }

    // Grid floor height at (x, z), or null if the cell is blocked / outside.
    gridHeight(x, z) {
        const g = this.grid;
        if (!g) return null;
        const cx = Math.floor((x - g.minX) / g.cell), cz = Math.floor((z - g.minZ) / g.cell);
        if (cx < 0 || cz < 0 || cx >= g.W || cz >= g.H) return null;
        return g.heights[cz * g.W + cx];
    }

    // Highest floor top under (x, z) that is not above maxY. Returns null if none.
    groundAt(x, z, maxY) {
        let best = null;
        const gh = this.gridHeight(x, z);
        if (gh !== null && gh <= maxY) best = gh;
        for (const f of this.floors) {
            if (x < f.min.x || x > f.max.x || z < f.min.z || z > f.max.z) continue;
            if (f.max.y > maxY) continue;
            if (best === null || f.max.y > best) best = f.max.y;
        }
        return best;
    }

    // Push a circle (player footprint) out of wall boxes it overlaps vertically.
    resolveWalls(pos) {
        const r = this.cfg.radius;
        const bottom = pos.y + this.cfg.stepHeight;
        const top = pos.y + this.cfg.bodyHeight;
        for (let iter = 0; iter < 3; iter++) {
            let pushed = false;
            for (const w of this.nearbyWalls(pos, bottom)) {
                if (w.max.y <= bottom || w.min.y >= top) continue;
                const cx = pc.math.clamp(pos.x, w.min.x, w.max.x);
                const cz = pc.math.clamp(pos.z, w.min.z, w.max.z);
                let dx = pos.x - cx, dz = pos.z - cz;
                const d2 = dx * dx + dz * dz;
                if (d2 >= r * r) continue;
                if (d2 > 1e-8) {
                    const d = Math.sqrt(d2);
                    pos.x = cx + (dx / d) * r;
                    pos.z = cz + (dz / d) * r;
                } else {
                    // Center is inside the box: push out along the shortest axis.
                    const pen = [pos.x - w.min.x, w.max.x - pos.x, pos.z - w.min.z, w.max.z - pos.z];
                    const i = pen.indexOf(Math.min(...pen));
                    if (i === 0) pos.x = w.min.x - r;
                    else if (i === 1) pos.x = w.max.x + r;
                    else if (i === 2) pos.z = w.min.z - r;
                    else pos.z = w.max.z + r;
                }
                pushed = true;
            }
            if (!pushed) break;
        }
    }

    // Config wall boxes plus blocked grid cells around the player, treated as solid boxes.
    *nearbyWalls(pos, bottom) {
        yield* this.walls;
        const g = this.grid;
        if (!g) return;
        const r = this.cfg.radius;
        const x0 = Math.floor((pos.x - r - g.minX) / g.cell), x1 = Math.floor((pos.x + r - g.minX) / g.cell);
        const z0 = Math.floor((pos.z - r - g.minZ) / g.cell), z1 = Math.floor((pos.z + r - g.minZ) / g.cell);
        const box = this._cellBox || (this._cellBox = { min: new pc.Vec3(), max: new pc.Vec3() });
        for (let cz = z0; cz <= z1; cz++) {
            for (let cx = x0; cx <= x1; cx++) {
                const inside = cx >= 0 && cz >= 0 && cx < g.W && cz < g.H;
                const h = inside ? g.heights[cz * g.W + cx] : null;
                // Blocked cell, or a ledge too high to step onto.
                if (h !== null && h <= bottom) continue;
                box.min.set(g.minX + cx * g.cell, -1e4, g.minZ + cz * g.cell);
                box.max.set(box.min.x + g.cell, 1e4, box.min.z + g.cell);
                yield box;
            }
        }
    }

    update(dt) {
        dt = Math.min(dt, 0.05); // avoid tunnelling after a hitch
        const kb = this.app.keyboard;
        let mx = 0, mz = 0, my = 0;
        if (this.enabled) {
            if (kb.isPressed(pc.KEY_W) || kb.isPressed(pc.KEY_UP)) mz += 1;
            if (kb.isPressed(pc.KEY_S) || kb.isPressed(pc.KEY_DOWN)) mz -= 1;
            if (kb.isPressed(pc.KEY_D) || kb.isPressed(pc.KEY_RIGHT)) mx += 1;
            if (kb.isPressed(pc.KEY_A) || kb.isPressed(pc.KEY_LEFT)) mx -= 1;
            if (this.fly) {
                if (kb.isPressed(pc.KEY_E) || kb.isPressed(pc.KEY_SPACE)) my += 1;
                if (kb.isPressed(pc.KEY_Q)) my -= 1;
            }
        }
        if (mx || mz || my) this.moving = true;

        // One walking speed. Shift only speeds up the debug/editor fly camera.
        const speed = this.fly ? this.cfg.walkSpeed * (kb.isPressed(pc.KEY_SHIFT) ? 4 : 2) : this.cfg.walkSpeed;

        // Movement on the horizontal plane, relative to where the camera looks.
        const yawRad = this.yaw * pc.math.DEG_TO_RAD;
        this._fwd.set(-Math.sin(yawRad), 0, -Math.cos(yawRad));
        this._right.set(Math.cos(yawRad), 0, -Math.sin(yawRad));
        let vx = this._fwd.x * mz + this._right.x * mx;
        let vz = this._fwd.z * mz + this._right.z * mx;
        const len = Math.hypot(vx, vz);
        if (len > 1) { vx /= len; vz /= len; }

        if (this.fly) {
            this.feet.x += vx * speed * dt;
            this.feet.z += vz * speed * dt;
            this.feet.y += my * speed * dt;
            this.vy = 0;
            this.applyCamera();
            return;
        }

        const prev = this.feet.clone();
        const next = this.feet.clone();
        next.x += vx * speed * dt;
        next.z += vz * speed * dt;
        this.resolveWalls(next);

        // Only accept horizontal movement if there's walkable floor there.
        let ground = this.groundAt(next.x, next.z, this.feet.y + this.cfg.stepHeight);
        if (ground === null) {
            // Try sliding along each axis separately before giving up.
            const tryX = new pc.Vec3(next.x, prev.y, prev.z);
            const tryZ = new pc.Vec3(prev.x, prev.y, next.z);
            const gx = this.groundAt(tryX.x, tryX.z, prev.y + this.cfg.stepHeight);
            const gz = this.groundAt(tryZ.x, tryZ.z, prev.y + this.cfg.stepHeight);
            if (gx !== null) { next.copy(tryX); ground = gx; }
            else if (gz !== null) { next.copy(tryZ); ground = gz; }
            else { next.copy(prev); ground = this.groundAt(prev.x, prev.z, prev.y + this.cfg.stepHeight); }
            this.resolveWalls(next);
        }
        this.feet.x = next.x;
        this.feet.z = next.z;

        // Gravity: fall towards the ground, never through it.
        this.vy -= this.cfg.gravity * dt;
        this.feet.y += this.vy * dt;
        if (ground !== null && this.feet.y <= ground) {
            this.feet.y = ground;
            this.vy = 0;
            this.grounded = true;
        } else {
            this.grounded = false;
        }

        this.applyCamera(dt);
    }

    applyCamera(dt = 0) {
        // Smooth the camera height so small bumps in the floor estimate don't jitter the view.
        const target = this.feet.y + this.cfg.eyeHeight;
        if (this.camY === null || this.fly || dt === 0) this.camY = target;
        else this.camY += (target - this.camY) * Math.min(1, dt * 10);
        this.camera.setPosition(this.feet.x, this.camY, this.feet.z);
        this.camera.setEulerAngles(this.pitch, this.yaw, 0);
    }

    teleport(pos, yaw, pitch) {
        this.feet.set(...pos);
        const g = this.groundAt(pos[0], pos[2], pos[1] + 2);
        if (g !== null && !this.fly) this.feet.y = g;
        if (yaw !== undefined) this.yaw = yaw;
        if (pitch !== undefined) this.pitch = pitch;
        this.vy = 0;
        this.camY = null;
        this.applyCamera();
    }

    drawDebug() {
        const green = new pc.Color(0.2, 1, 0.3);
        const red = new pc.Color(1, 0.3, 0.2);
        // Outline of the walkable area near the player (edges between walkable and blocked cells).
        const g = this.grid;
        if (g) {
            const range = 12;
            const x0 = Math.max(0, Math.floor((this.feet.x - range - g.minX) / g.cell));
            const x1 = Math.min(g.W - 1, Math.floor((this.feet.x + range - g.minX) / g.cell));
            const z0 = Math.max(0, Math.floor((this.feet.z - range - g.minZ) / g.cell));
            const z1 = Math.min(g.H - 1, Math.floor((this.feet.z + range - g.minZ) / g.cell));
            const H = (cx, cz) => (cx < 0 || cz < 0 || cx >= g.W || cz >= g.H) ? null : g.heights[cz * g.W + cx];
            const pts = [];
            for (let cz = z0; cz <= z1; cz++) {
                for (let cx = x0; cx <= x1; cx++) {
                    const h = H(cx, cz);
                    if (h === null) continue;
                    const xa = g.minX + cx * g.cell, za = g.minZ + cz * g.cell, xb = xa + g.cell, zb = za + g.cell, y = h + 0.03;
                    if (H(cx - 1, cz) === null) pts.push(new pc.Vec3(xa, y, za), new pc.Vec3(xa, y, zb));
                    if (H(cx + 1, cz) === null) pts.push(new pc.Vec3(xb, y, za), new pc.Vec3(xb, y, zb));
                    if (H(cx, cz - 1) === null) pts.push(new pc.Vec3(xa, y, za), new pc.Vec3(xb, y, za));
                    if (H(cx, cz + 1) === null) pts.push(new pc.Vec3(xa, y, zb), new pc.Vec3(xb, y, zb));
                }
            }
            if (pts.length) this.app.drawLines(pts, green, false);
        }
        for (const f of this.floors) {
            if (f.max.x - f.min.x > 1000) continue; // skip fallback plane
            this.app.drawWireAlignedBox(f.min, f.max, green, false);
        }
        for (const w of this.walls) this.app.drawWireAlignedBox(w.min, w.max, red, false);
    }
}
