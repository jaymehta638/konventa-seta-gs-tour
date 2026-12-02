// Scene configuration: everything that depends on the specific capture lives here.
// Units are scene units (this capture is roughly metric).
// Use debug mode (?debug in the URL) to fly around, show colliders (C) and log positions (P).

export const CONFIG = {
    // The capture as one compressed file: every splat at full quality (its name tells the engine the format).
    sceneUrl: 'assets/scene.sog',
    sceneFilename: 'scene.sog',
    // The same file split into parts under 25 MB (tools/split-scene.mjs), downloaded in parallel and joined
    // in the browser. Lets hosts with a per-file size limit (Cloudflare Pages) serve the full-quality scene.
    sceneParts: ['assets/scene/scene.sog.1', 'assets/scene/scene.sog.2', 'assets/scene/scene.sog.3'],
    // Experimental streamed level-of-detail version (tools/build-lod.mjs), used with ?lod.
    lodSceneUrl: 'assets/lod/lod-meta.json',
    // LOD falloff: full detail within lodBaseDistance metres; the next levels start at
    // x lodMultiplier each (here 25 m, 75 m, 225 m), where the difference is not visible.
    lod: { lodBaseDistance: 25, lodMultiplier: 3 },
    // Coarsest-allowed level for the very first image (0 = full detail). Full detail follows right after.
    firstViewLod: 2,
    collisionUrl: 'assets/collision.json',

    // Performance mode (integrated graphics, phones; see index.html): the streamed scene, never the
    // full-detail level (half the splats nearby, fewer far away), and a render resolution that adapts
    // between 55% and 100% of the screen to hold a smooth frame rate.
    perf: {
        lod: { lodBaseDistance: 12, lodMultiplier: 2.5 },
        lodRangeMin: 1,
        splatBudget: 1_500_000,
        startScale: 0.8,
        minScale: 0.55,
        maxScale: 1,
        targetFps: 40,
        headroomFps: 55
    },

    // 3DGS captures usually come in upside down (COLMAP convention), so flip them.
    sceneEuler: [0, 0, 180],

    // Player
    eyeHeight: 1.65,        // camera height above the feet
    bodyHeight: 1.8,
    radius: 0.25,           // player collision radius
    stepHeight: 0.3,        // max ledge the player can step up
    walkSpeed: 2.8,         // m/s, one speed for W A S D (brisk pace, the scene is large)
    gravity: 9.81,
    mouseSensitivity: 0.12, // degrees per pixel

    // Start in the lane facing the pink houses, with St. Peter's Church spire behind them.
    spawn: { position: [15, 0, -24.2], yaw: 208, pitch: 5 },

    // Walkable surfaces. The player stands on the highest top surface beneath them.
    // Anywhere with no floor underneath is not walkable (keeps users inside accessible areas).
    floors: [
        // { min: [x, y, z], max: [x, y, z] }
    ],

    // Solid obstacles: walls, pillars, benches, etc.
    walls: [
        // { min: [x, y, z], max: [x, y, z] }
    ],

    hotspots: [
        {
            id: 'courtyard',
            // On the pink wall between the barred window and the drainpipe, beside the wooden door.
            position: [27, 3.05, -9.48],
            title: 'A Courtyard Through History',
            image: 'assets/hotspot2.png',
            text: 'Step into the history of Old Riga. Konventa Sēta is a unique architectural complex with roots dating back to the 13th century. Its historic buildings, charming passageways and intimate courtyard preserve the atmosphere of medieval Riga.'
        },
        {
            id: 'centuries',
            // On the white facade between the archway and the white door.
            position: [8.7, 2.95, -26.06],
            title: 'A Place Through the Centuries',
            image: 'assets/hotspot1.png',
            text: 'Konventa Sēta has witnessed centuries of Riga’s history. Originally home to the Livonian Brothers of the Sword in the 13th century, the complex later became the Convent of the Holy Spirit, which provided shelter for those in need. Over time, it evolved into a distinctive ensemble of historic buildings, courtyards and narrow passages, preserving a unique part of Riga’s medieval urban heritage.'
        }
    ]
};
