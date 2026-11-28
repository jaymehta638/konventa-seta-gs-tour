import { defineConfig } from 'vite';
import fs from 'fs';
import path from 'path';

// Dev-only endpoint for the collision editor (?edit): saves the edited grid into
// public/assets/collision.json. The first save keeps a backup of the original file.
function saveCollision() {
    return {
        name: 'save-collision',
        apply: 'serve',
        configureServer(server) {
            server.middlewares.use('/__save-collision', (req, res) => {
                if (req.method !== 'POST') { res.statusCode = 405; res.end('POST only'); return; }
                let body = '';
                req.on('data', (c) => { body += c; if (body.length > 20e6) req.destroy(); });
                req.on('end', () => {
                    try {
                        const data = JSON.parse(body);
                        if (typeof data.heightsB64 !== 'string' || !data.W || !data.H) throw new Error('not a collision grid');
                        const dir = path.resolve(server.config.root, 'public/assets');
                        const file = path.join(dir, 'collision.json');
                        const backup = path.join(dir, 'collision.backup.json');
                        if (fs.existsSync(file) && !fs.existsSync(backup)) fs.copyFileSync(file, backup);
                        fs.writeFileSync(file, JSON.stringify(data));
                        res.end('ok');
                    } catch (err) {
                        res.statusCode = 400;
                        res.end(String(err.message || err));
                    }
                });
            });
        }
    };
}

export default defineConfig({
    base: './',
    server: {
        port: 5173,
        // Don't full-reload the page when the editor saves collision.json.
        watch: { ignored: ['**/public/assets/collision*.json'] }
    },
    build: { target: 'es2022', chunkSizeWarningLimit: 2000 },
    plugins: [saveCollision()]
});
