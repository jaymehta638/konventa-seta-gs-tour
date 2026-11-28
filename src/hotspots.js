import * as pc from 'playcanvas';

// Hotspots are 3D points in the scene. Each frame they are projected to the screen and an
// HTML marker is placed there, so they stay anchored as the camera moves.
// While walking (pointer locked), aim the centre crosshair at a hotspot and click.
// When the mouse is free, markers can be clicked directly.

const AIM_RADIUS_PX = 70;   // how close to the crosshair counts as "aimed at"
const MAX_DISTANCE = 12;    // hide markers further away than this

export class Hotspots {
    constructor(camera, hotspots, { container, onOpen }) {
        this.camera = camera;
        this.onOpen = onOpen;
        this.items = hotspots.map((h) => {
            const el = document.createElement('button');
            el.className = 'hotspot';
            el.setAttribute('aria-label', h.title);
            el.innerHTML = '<span class="hotspot-dot"></span><span class="hotspot-label"></span>';
            el.querySelector('.hotspot-label').textContent = h.title;
            el.addEventListener('click', (e) => { e.stopPropagation(); onOpen(h); });
            container.appendChild(el);
            return { data: h, el, world: new pc.Vec3(...h.position), screen: new pc.Vec3() };
        });
        this.aimed = null;
    }

    update() {
        const cam = this.camera.camera;
        const w = window.innerWidth, h = window.innerHeight;
        const cx = w / 2, cy = h / 2;
        let best = null, bestD = AIM_RADIUS_PX;
        const camPos = this.camera.getPosition();

        for (const it of this.items) {
            cam.worldToScreen(it.world, it.screen);
            const dist = camPos.distance(it.world);
            const visible = it.screen.z > 0 && dist < MAX_DISTANCE &&
                it.screen.x > -50 && it.screen.x < w + 50 && it.screen.y > -50 && it.screen.y < h + 50;
            it.el.style.display = visible ? '' : 'none';
            if (!visible) continue;
            it.el.style.transform = `translate(${it.screen.x}px, ${it.screen.y}px)`;
            // Shrink slightly with distance so far markers feel further away.
            it.el.style.setProperty('--s', pc.math.clamp(4 / Math.max(dist, 0.1), 0.8, 1.2).toFixed(3));
            const d = Math.hypot(it.screen.x - cx, it.screen.y - cy);
            if (d < bestD) { bestD = d; best = it; }
        }
        for (const it of this.items) it.el.classList.toggle('aimed', it === best);
        this.aimed = best;
    }

    // Called on click while pointer is locked. Returns true if a hotspot was opened.
    activateAimed() {
        if (!this.aimed) return false;
        this.onOpen(this.aimed.data);
        return true;
    }

    setVisible(v) {
        for (const it of this.items) it.el.style.visibility = v ? '' : 'hidden';
    }
}
