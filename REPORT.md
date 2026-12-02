# Technical Report – Konventa Sēta Gaussian Splat Tour

**Live URL:** https://tour.jaymehtagames.com/
**Source code:** https://github.com/jaymehta638/konventa-seta-gs-tour
**Author:** Jay Mehta

## Technologies

- **PlayCanvas Engine 2.24** (WebGL2) for Gaussian Splat rendering
- **SOG** compressed splat format
- **Custom first-person controller** with collision generated from the capture (no physics engine)
- **HTML/CSS** for the loading screen, hotspots and info panels
- **Vite** for the build, **Cloudflare Pages** for hosting

## Optimization

| | Size | Splats |
|---|---|---|
| Original PLY | 1,124 MB | 4,993,771 |
| Delivered SOG | **62.5 MB (18× smaller)** | 4,993,771 (full quality) |

- The scene download starts as soon as the page opens, before the JavaScript runs. It comes as 3 parts of about 21 MB that download in parallel and are joined in the browser.
- The JS bundle includes only the engine parts used: 404 KB gzipped.
- Collision uses a 20 KB walkable-area map generated from the splats, so there are no extra models and no physics engine.
- The scene renders at the screen's native resolution, without antialiasing (splats are already soft).
- Sorting runs on a worker thread, so input and rendering stay smooth.
- Hotspot images load only when opened, and the scene file is cached for repeat visits.

## Performance results

Measured on the live site with the built-in performance panel (press **M** in the tour).

**Setup:** laptop with Ryzen 7 6800H, RTX 3050 Laptop GPU and 16 GB RAM. Brave browser, Windows 11, laptop screen (1920×918), home broadband.

| Metric | Result |
|---|---|
| Scene download | 62.5 MB in 6.0 s |
| Time to first image | 8.4 s |
| Time to interactive | 8.4 s |
| Average FPS while navigating | **57** |
| JS memory (peak) | 269 MB |

## Scaling to larger spaces

- **Streaming:** a streamed level-of-detail version is included (`?lod`). It loads in about 1.4 s and renders fewer splats far away. Larger buildings would use this, loading only the area around the visitor.
- **Multiple spaces:** each space gets its own scene and collision map, preloaded when the visitor approaches.
- **Weaker devices:** a performance mode turns on automatically for integrated graphics (Intel, AMD Radeon Graphics) and phones. It uses the streamed scene and adapts the render resolution. On an AMD Radeon 680M, rendering went from 16 to 47 frames per second at laptop-screen size. Visitors can switch it on the start screen.
