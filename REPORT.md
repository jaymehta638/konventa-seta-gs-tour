# Technical Report – Konventa Sēta Gaussian Splat Web Prototype

**Live URL:** https://konventa-seta-gs-tour.netlify.app/
**Source code:** https://github.com/jaymehta638/konventa-seta-gs-tour
**Author:** Jay Mehta

## 1. Technologies and libraries

| Area | Choice |
|---|---|
| Rendering | PlayCanvas Engine 2.24 (WebGL2, optional WebGPU via `?webgpu`) |
| Scene format | SOG (compressed Gaussian Splat format, WebP-based); optional streamed LOD built with `@playcanvas/splat-transform` |
| Navigation and collision | Custom first-person controller, with a collision grid generated from the capture (`tools/gen-collision.mjs`) |
| UI | HTML/CSS overlays (loading screen, hotspot markers, info panels) |
| Build and hosting | Vite 6, Netlify |

There's no physics engine and no other runtime dependency.

## 2. Optimization

### Scene file
| | Size | Splats |
|---|---|---|
| Original PLY (`scene.ply`) | 1,124 MB | 4,993,771 (SH degree 3) |
| **Delivered SOG (`scene.sog`)** | **62.5 MB (18× smaller)** | 4,993,771, full quality |

SOG stores positions, colours and spherical harmonics as quantized WebP textures. The browser's native image decoder unpacks them, which is fast and doesn't block the page.

A streamed level-of-detail version was also built and tested (`tools/build-lod.mjs`, open the tour with `?lod`). It has 4 levels (5.0M / 2.5M / 1.0M / 0.4M splats) in small chunks that load on demand, and needs only about 5 MB for the first view. It renders about 40% fewer splats. On slower connections and integrated GPUs, however, visitors could see coarse levels and missing chunks while streaming, so the full-quality single file is the default. For a larger multi-space twin, streaming would be the way forward (see section 4).

### Rendering performance
- **Full resolution:** the scene always renders at the screen's own pixel density (capped at 2× for very high-DPI screens, where splat cost would explode for little visible gain).
- Antialiasing is off, since splats are already soft.
- Sorting runs on a worker thread, so the main thread stays free for input and rendering.

### Loading
- The scene download starts from the HTML `<head>`, before the JavaScript bundle runs.
- The collision grid is 20 KB gzipped and loads in parallel.
- The JS bundle includes only the engine parts used (camera and splat rendering): **404 KB gzipped**, against 554 KB for the full engine.
- Hotspot images load only when a panel opens.
- The scene file is cached by the browser, so a second visit starts almost instantly.
- The user can start walking as soon as the first frame has rendered.

### Runtime
- Collision is one grid lookup per frame, with no physics simulation and no per-frame memory allocations.

### Collision proxy (for navigation)
Splats have no surfaces, so a walkable height map is generated from the capture:
- 20 cm cells; floor height is taken from the densest low splats.
- A cell is blocked where splats are dense at body height (walls, doors, planters).
- Blurry edge areas of the capture are excluded, and small gaps in the floor estimate are filled.
- Only areas reachable from the start point are kept.

The result is about 960 m² of walkable courtyards and passages. Eye height is 1.65 m, walking speed 2.8 m/s (one speed, no sprint key), gravity 9.81 m/s², and steps up to 30 cm can be climbed.

## 3. Performance results

Measured on the live Netlify deployment with the built-in performance panel (press **M** in the tour).

**Test setup**
- Hardware: laptop with AMD Ryzen 7 6800H, NVIDIA GeForce RTX 3050 Laptop GPU (and integrated Radeon 680M), 16 GB RAM
- Browser: Brave (Chromium 158), Windows 11
- Displays: external monitor (1920×951 render, pixel ratio 1.0) and the laptop screen (1920×918 render, pixel ratio 1.25)
- Network: home broadband, about 58–88 Mbit/s

| Metric | External monitor | Laptop screen |
|---|---|---|
| Scene download | 62.5 MB | 62.5 MB |
| Download time | 9.0 s | 6.0 s |
| Scene decode | 0.6 s | 0.7 s |
| Time to first image | 11.5 s | 8.4 s |
| Time to interactive | 11.5 s | 8.4 s |
| **Average FPS while navigating** | **47** (38 s) | **57** (65 s) |
| Worst 30-frame FPS | 30.6 | 27.7 |
| JS heap memory (current / peak) | 125 / 247 MB | 124 / 269 MB |
| Splats rendered | 4,993,771 (full quality) | 4,993,771 (full quality) |

On the same laptop, browsers that run on the integrated Radeon GPU instead of the RTX 3050 reach about 10–20 FPS. That makes the dedicated GPU the deciding factor for 5M-splat scenes, which matches the expected hardware target for a digital twin. For weaker devices, the options tested in this prototype are listed in section 4.

Notes:
- *Time to first image* is measured from opening the page to the first rendered frame of the scene. *Time to interactive* is when the user can start walking.
- FPS counts only frames where the user is moving or looking around.
- Browsers don't expose GPU memory to web pages. The JS heap is reported instead.

## 4. Scaling to larger digital twins

- **Multiple spaces:** each space gets its own streamed scene and collision grid. The next space preloads as the user approaches a doorway, and spaces far away are unloaded.
- **Streaming LOD:** built and tested in this prototype (`?lod`). Larger buildings use the same pipeline: only the chunks around the visitor load at full detail, so download size and GPU cost depend on the view, not on the size of the building.
- **Options for weaker devices** (all built into this prototype; `?bench=0` compares them automatically on the visitor's machine):
  - WebGPU renderer with GPU sorting (`?webgpu`, with automatic WebGL2 fallback)
  - Lower render resolution (`?dpr=0.75`)
  - Adaptively simplified 3M-splat scene: 40 MB, 40% fewer splats (`?scene=assets/scene-3m.sog`)
  - Streamed LOD (`?lod`)
  - A production version would pick between these automatically based on the measured frame rate.
