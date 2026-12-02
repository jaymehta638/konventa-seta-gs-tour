# Konventa Sēta – Interactive Gaussian Splat Tour

A browser-based, first-person walkthrough of a Gaussian Splatting capture of Konventa Sēta (Old Riga).
Runs in any modern desktop browser. No plugins, no Unity, no install.

## Run locally

Requires Node.js 18+.

```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # production build in dist/
npm run preview    # serve the production build
```

## Controls

| Input | Action |
|---|---|
| W A S D / arrow keys | Walk |
| Mouse | Look around (pointer lock) |
| Aim + click, or click a marker | Open hotspot info |
| Esc | Close panel / release mouse |
| M | Performance panel (copy results as JSON) |

Performance mode: on computers with integrated graphics (Intel, AMD Radeon Graphics) and on phones it turns on automatically. It loads the streamed scene with half the detail nearby and lets the render resolution drop to 55% of the screen to stay smooth (about 3× faster on an AMD Radeon 680M). Visitors can switch it on or off on the start screen; the choice is remembered. Settings are in `CONFIG.perf` in `src/config.js`.

URL options: `?perf=1` / `?perf=0` (force performance mode on/off), `?debug` (fly mode `F`, walkable-area outline `C`, log position `P`), `?dpr=2` (render resolution cap, default 2), `?webgpu` (try WebGPU, falls back to WebGL2), `?lod` (experimental streamed level-of-detail scene), `?edit` (collision editor).

## Project structure

```
index.html              UI shell: loading screen, start screen, info panel, metrics panel
src/main.js             App setup, scene loading with progress, input/UI state, metrics wiring
src/controller.js       First-person controller: walking, gravity, collision against the walkable grid
src/hotspots.js         3D-anchored hotspot markers and aim-to-click
src/metrics.js          Load timing, FPS while navigating, memory
src/config.js           Scene-specific settings: spawn, speeds, hotspots
src/governor.js         Quality settings: distance-based LOD, adaptive resolution (never below native)
src/editor.js           Collision editor (?edit)
tools/build-lod.mjs     Builds the streamed level-of-detail scene from the PLY capture
tools/gen-collision.mjs Generates the walkable collision grid from the PLY capture
public/assets/          scene/ (the scene in 3 parts), lod/ (optional streamed scene), collision.json, hotspot images
```

## How collision works

Gaussian splats have no surfaces, so `tools/gen-collision.mjs` builds a collision proxy from the capture itself:

1. Splats are binned into 20 cm cells on the ground plane.
2. Each cell's floor height is the densest thin slab among its lowest splats.
3. A cell is blocked if there's a dense cluster of splats at body height (walls, doors, planters, trees).
4. Areas where the capture is blurry (median splat size above 4 cm) are excluded, so users stay where the scene looks good.
5. Small gaps where no floor was found are filled from their neighbours, so there are no invisible pillars.
6. Only cells reachable from the spawn point by steps of 30 cm or less are kept.

The controller treats blocked cells as solid boxes (player radius 25 cm), applies gravity, and snaps to the floor height. There's no physics engine dependency.

```bash
node tools/gen-collision.mjs <scene.ply> public/assets/collision.json <spawnX> <spawnZ>
```

### Editing collision by hand

Run `npm run dev` and open `http://localhost:5173/?edit`. The walkable grid is drawn over the scene:
green hatching is walkable floor, the yellow line is the edge of the walkable area, and red marks blocked cells.

| Input | Action |
|---|---|
| Right mouse drag | Look around |
| W A S D, Q / E | Fly, down / up (Shift = faster) |
| F | Switch between flying and a walk test with collision |
| Left mouse drag | Paint |
| 1 / 2 | Paint walkable / blocked |
| [ ] | Brush size |
| Ctrl+Z | Undo |
| Ctrl+S | Save to `public/assets/collision.json` (the first save keeps `collision.backup.json`) |

Once a grid has been edited by hand, the generator refuses to overwrite it unless you add `--force`.

## Deploy

Live at https://tour.jaymehtagames.com, hosted on Cloudflare Pages (project `konventa-seta-tour`).
To publish a change, run `npm run deploy` (the first time on a computer, run `npx wrangler login` first).

Any static host works: `npm run build`, then upload `dist/` (Netlify, Vercel, GitHub Pages, S3/CloudFront).
The scene is stored as 3 parts under 25 MB, because some hosts (Cloudflare Pages) limit file size.
After re-exporting the scene, split it again with `node tools/split-scene.mjs <scene.sog> public/assets/scene`.
Enable gzip/brotli for `.js` and `.json`, and caching for `assets/scene/` and `assets/lod/` (see `public/_headers` and `netlify.toml`).

## Rebuilding the streamed scene

```bash
node tools/build-lod.mjs <scene.ply> [gpuIndex]
```

This makes 4 levels of detail (100%, 50%, 20%, 8% of the splats) and writes them as streamed SOG chunks to `public/assets/lod/`.
