# Technical Report – Konventa Sēta Gaussian Splat Web Prototype

**Live URL:** _[Netlify link]_
**Source code:** https://github.com/jaymehta638/konventa-seta-gs-tour
**Author:** Jay Mehta

## 1. Technologies and libraries

| Area | Choice |
|---|---|
| Rendering | PlayCanvas Engine 2.24 (WebGL2, optional WebGPU via `?webgpu`) |
| Scene format | SOG (compressed Gaussian Splat format, WebP-based) |
| Navigation and collision | Custom first-person controller, with a collision grid generated from the capture (`tools/gen-collision.mjs`) |
| UI | HTML/CSS overlays (loading screen, hotspot markers, info panels) |
| Build and hosting | Vite 6, Netlify |

There's no physics engine and no other runtime dependency.

## 2. Optimization

### Scene file
| | Size | Splats |
|---|---|---|
| Original PLY (`scene.ply`) | 1,124 MB | 4,993,771 (SH degree 3) |
| Delivered SOG (`scene.sog`) | **62.5 MB (18× smaller)** | 4,993,771 |

SOG stores positions, colours and spherical harmonics as quantized WebP textures. The browser's native image decoder unpacks them, which is fast and doesn't block the page.

### Loading
- The scene download starts from the HTML `<head>` (preload), before any JavaScript runs.
- The download is streamed, with a real progress bar (MB received / total).
- The collision grid is 20 KB gzipped and loads in parallel.
- The JS bundle includes only the engine parts used (camera and splat rendering): **404 KB gzipped**, against 554 KB for the full engine.
- Hotspot images load only when a panel opens.
- The user can start walking as soon as the first frame has rendered.

### Runtime
- Render resolution is capped at 1.5× device pixel ratio. Splat cost scales with pixel count, so this avoids 4K-size framebuffers on high-DPI screens.
- Antialiasing is off, since splats are already soft.
- Collision is one grid lookup per frame, with no physics simulation and no per-frame memory allocations.

### Collision proxy (for navigation)
Splats have no surfaces, so a walkable height map is generated from the capture:
- 20 cm cells; floor height is taken from the densest low splats.
- A cell is blocked where splats are dense at body height (walls, doors, planters).
- Blurry edge areas of the capture are excluded, and small gaps in the floor estimate are filled.
- Only areas reachable from the start point are kept.

The result is about 960 m² of walkable courtyards and passages. Eye height is 1.65 m, walking speed 1.4 m/s (Shift: 2.8 m/s), gravity 9.81 m/s², and steps up to 30 cm can be climbed.

## 3. Performance results

Measured with the built-in performance panel (press **M** in the tour) on the production build.

**Test setup**
- Hardware: _[CPU]_, AMD Radeon integrated graphics, _[RAM]_
- Browser: _[Chrome version]_, Windows 11
- Resolution: _[e.g. 1920×1080]_
- Network: _[connection speed]_, and Chrome DevTools "Fast 4G" throttling

| Metric | Normal network | Fast 4G (throttled) |
|---|---|---|
| Download size | 62.5 MB | 62.5 MB |
| Time to first image | | |
| Time to interactive | | |
| Average FPS while navigating | | |
| Worst 30-frame FPS | | |
| JS heap memory (peak) | | |

Notes:
- *Time to first image* is measured from opening the page to the first rendered frame of the scene. *Time to interactive* is when the user can start walking.
- FPS counts only frames where the user is moving or looking around.
- Browsers don't expose GPU memory to web pages. The JS heap is reported instead.

## 4. Scaling to larger digital twins

- **Multiple spaces:** each space gets its own SOG and collision grid. The next space preloads as the user approaches a doorway, and spaces far away are unloaded.
- **Streaming LOD:** PlayCanvas supports streamed level-of-detail splats (generated with `splat-transform`). Low detail loads first and refines nearby, which cuts time to first image on large buildings.
- **Splat reduction:** cropping and floater removal with `splat-transform` or SuperSplat would lower both file size and GPU cost for weaker devices.
