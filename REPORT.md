# Technical Report – Konventa Sēta Gaussian Splat Web Prototype

**Live URL:** _[Netlify link]_
**Source code:** https://github.com/jaymehta638/konventa-seta-gs-tour
**Author:** Jay Mehta

## 1. Technologies and libraries

| Area | Choice |
|---|---|
| Rendering | PlayCanvas Engine 2.24 (WebGL2, optional WebGPU via `?webgpu`) |
| Scene format | Streamed SOG with 4 levels of detail (`lod-meta.json`), built with `@playcanvas/splat-transform` |
| Navigation and collision | Custom first-person controller, with a collision grid generated from the capture (`tools/gen-collision.mjs`) |
| UI | HTML/CSS overlays (loading screen, hotspot markers, info panels) |
| Build and hosting | Vite 6, Netlify |

There's no physics engine and no other runtime dependency.

## 2. Optimization

### Scene file
| | Size | Splats |
|---|---|---|
| Original PLY (`scene.ply`) | 1,124 MB | 4,993,771 (SH degree 3) |
| Provided single SOG (`scene.sog`) | 62.5 MB, all downloaded before the first image | 4,993,771 |
| **Delivered: streamed LOD** | **~17 MB downloaded for the first view** (113 MB in total, fetched on demand) | 4 levels: 5.0M / 2.5M / 1.0M / 0.4M |

The capture was converted into a streamed level-of-detail scene (`tools/build-lod.mjs`):
- Three simplified levels were made with `splat-transform --decimate` (50%, 20% and 8% of the splats). Neighbouring splats are merged rather than deleted, so coarse levels still look solid.
- All four levels are split into spatial chunks of about 512k splats each, in SOG format (quantized WebP textures with full spherical harmonics).
- At runtime the engine picks, for each area, the level that matches its distance from the camera. Everything within 12 m is rendered at **full detail**. Coarser levels are used from 12 m, 36 m and 108 m away, where the difference isn't visible.

### Rendering performance
- **Fewer splats, same image:** distance-based LOD renders about 1.8–2.2M splats at a time instead of all 5M, with no visible loss up close. This cuts GPU raster cost and CPU sorting by more than half.
- **Adaptive resolution** (`src/governor.js`): if the frame rate stays below 50 FPS, the render resolution is lowered in small steps, but never below the screen's native resolution, so the image doesn't get blurry. It's raised again above 65 FPS. `?quality=max` renders every splat at full resolution.
- Render resolution is capped at 1.5× device pixel ratio. Splat cost scales with pixel count, so this avoids 4K-size framebuffers on high-DPI screens.
- Antialiasing is off, since splats are already soft.

### Loading
- **Progressive start:** the first image uses the coarser levels only (about 17 MB, compared with 62.5 MB for the single file). Full detail then streams in within a few seconds, while the visitor reads the start screen. Further chunks load in the background as the visitor moves.
- Chunks are cached by the browser, so a second visit starts almost instantly.
- The collision grid is 20 KB gzipped and loads in parallel.
- The JS bundle includes only the engine parts used (camera and splat rendering): **404 KB gzipped**, against 554 KB for the full engine.
- Hotspot images load only when a panel opens.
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

Measured with the built-in performance panel (press **M** in the tour) on the production build.

**Test setup**
- Hardware: _[CPU]_, AMD Radeon integrated graphics, _[RAM]_
- Browser: _[Chrome version]_, Windows 11
- Resolution: _[e.g. 1920×1080]_
- Network: _[connection speed]_, and Chrome DevTools "Fast 4G" throttling

| Metric | Normal network | Fast 4G (throttled) |
|---|---|---|
| Download before first image | ~17 MB | ~17 MB |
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

- **Multiple spaces:** each space gets its own streamed scene and collision grid. The next space preloads as the user approaches a doorway, and spaces far away are unloaded.
- **Streaming LOD:** already used in this prototype. Larger buildings use the same pipeline: only the chunks around the visitor load at full detail, so download size and GPU cost depend on the view, not on the size of the building.
- **Splat reduction:** cropping and floater removal with `splat-transform` or SuperSplat would lower both file size and GPU cost for weaker devices.
