# Technical Report – Konventa Sēta Gaussian Splat Web Prototype

**Live URL:** _[add after deploy]_
**Source code:** _[GitHub link]_
**Author:** Jay Mehta

## 1. Summary

The provided Gaussian Splatting capture of Konventa Sēta runs as an interactive first-person environment directly in the browser. Users walk with WASD and mouse look, under gravity, with collision against walls and obstacles. Two hotspots open information panels. A loading screen shows real download progress, and the scene becomes interactive as soon as it has rendered.

## 2. Technology choices

| Area | Choice | Why |
|---|---|---|
| Renderer | **PlayCanvas Engine 2.24** (WebGL2, optional WebGPU) | Native, actively maintained Gaussian Splat renderer. Loads the compressed SOG format directly, with GPU sorting and spherical harmonics. Runs in all modern desktop browsers with no plugins. |
| Scene format | **SOG** (WebP-texture-based, quantized) | About 18× smaller than the source PLY while keeping full spherical harmonics. Decoding is done by the browser's native WebP decoder, so it's fast and doesn't block the page. |
| Physics / collision | **Custom lightweight controller + collision grid generated from the capture** | A full physics engine (ammo.js) adds about 1.5 MB and needs hand-built collision meshes. A walkable height grid derived from the splats is about 20 KB gzipped, needs no manual modelling, and fits the walking use case. |
| UI | Plain HTML/CSS overlays | Crisp text at any resolution, accessible, and doesn't cost GPU time. |
| Build | Vite | Fast dev server and a small, tree-shaken production bundle. |

Unity was not used. The Unity Gaussian Splatting package relies on compute shaders, which Unity's WebGL target doesn't support. A web-native engine gives a much smaller download and faster start.

## 3. Optimization

### Scene file
| | Size | Splats |
|---|---|---|
| Original PLY (`scene.ply`) | 1,124 MB (1,178,531,441 bytes) | 4,993,771 (SH degree 3) |
| Provided SOG (`scene.sog`) | 62.5 MB (65,564,931 bytes) | 4,993,771 |
| Delivered | 62.5 MB (the provided SOG) | 4,993,771 |

The provided SOG is already about 18× smaller than the PLY, so it is delivered as is. Splat count could be reduced further with `splat-transform` (floater filtering, cropping to the walkable area), but that pass needs a machine with more RAM for a 5M-splat, 1.1 GB source.

### Loading
- The scene is **preloaded from the HTML `<head>`** (`<link rel="preload">`), so the download starts before any JavaScript runs.
- **Streaming download with a real progress bar** (bytes received / total).
- The collision grid (about 20 KB gzipped) loads in parallel with the scene.
- **JS bundle trimmed**: only the engine systems used (camera and gaussian splats) are included. 396 KB gzipped (down from 554 KB with the full engine).
- Hotspot images load only when a panel opens.
- The user can start as soon as the first frame has rendered.

### Runtime
- **Render resolution capped** at 1.5× device pixel ratio. Splat cost scales with pixel count, and this avoids 4K-class framebuffers on high-DPI laptops for little visible gain (`?dpr=` to override).
- Antialiasing off (splats are already soft, so MSAA only costs fill rate).
- Collision is an O(1) grid lookup per frame. There's no physics simulation.
- No per-frame allocations in the hot path of the controller.

## 4. Navigation and collision

- Eye height 1.65 m, walking speed 1.4 m/s (average human pace), Shift for 2.8 m/s.
- Gravity 9.81 m/s². The player snaps to the floor and can't fall through it.
- Collision radius 25 cm. Steps up to 30 cm are walkable.
- **Collision proxy generated from the capture** (`tools/gen-collision.mjs`):
  - 20 cm grid on the ground plane. Floor height per cell is estimated from the lowest dense splats.
  - A cell is blocked if dense splats exist at body height (walls, doors, planters, trees).
  - Areas where the capture is blurry (median splat size above 2 cm) are excluded, keeping users where the scene looks good.
  - Only areas connected to the spawn point are walkable.
  - Result: about 819 m² of walkable courtyards and passages.
- Verified: walking into walls, the door steps and the planters stops the player. Dropping from 3 m lands on the floor. Speed measured at 1.40 m/s.

## 5. Hotspots

- Two hotspots, anchored in 3D world space and re-projected every frame so they stay in place as the camera moves:
  1. **A Courtyard Through History**, above the planter tree in the inner courtyard, visible from the start position.
  2. **A Place Through the Centuries**, beside the historic white double door, a few steps away.
- Open them by aiming the crosshair and clicking (while walking), or by clicking the marker directly (mouse released).
- The panel shows the image, title, text and a close button. Movement pauses while it's open. Closing it (×, Esc or clicking outside) returns straight to walking.

## 6. Performance results

Measured with the built-in performance panel (press **M** → *Copy results*).

**Test setup**
- Hardware: _[CPU, GPU, RAM]_
- Browser: _[Chrome version]_
- Display / render resolution: _[e.g. 1920×1080, DPR 1.0]_
- Network: _[e.g. 100 Mbps fibre; and Chrome DevTools "Fast 4G" throttling]_

| Metric | Normal network | Throttled (Fast 4G) |
|---|---|---|
| Scene download size | | |
| Time to first scene image | | |
| Time to interactive | | |
| Average FPS while navigating | | |
| Worst 30-frame FPS | | |
| JS heap memory (peak) | | |

Notes:
- *Time to first image* = from navigation start to the first rendered frame containing the scene.
- *FPS* only counts frames where the user is moving or looking around.
- GPU memory isn't exposed to web pages. The splat data occupies roughly _[estimate]_ of GPU memory as textures.

## 7. Path to multi-space digital twins

This prototype was structured to scale:
- **Multiple connected spaces:** each space would be its own SOG and collision grid. Neighbouring spaces preload when the user approaches a doorway or passage and are released when they're far away.
- **Streaming LOD:** PlayCanvas supports streamed level-of-detail splats (`lod-meta.json`, generated by `splat-transform`). Distant areas load at low detail first and refine on approach. This would cut time-to-first-image on large buildings.
- **Collision:** the same grid generator runs per space. Multi-floor buildings would use one grid per floor, linked at stairs.

## 8. Known limitations

- The edges of the capture are blurry. Walkable areas are restricted to well-captured parts, but looking outward from an edge still shows soft areas.
- Collision is 2.5D (height grid), which suits walking. Overhangs and multi-level spaces would need per-floor grids.
- Pointer lock needs a click to start (a browser security requirement).
