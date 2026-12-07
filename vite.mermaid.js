// The diagram renderer frame (src/mermaid-frame/) and the Mermaid build it loads, served at /mermaid/ from this app
// and never bundled: the frame is a sandboxed iframe whose CSP runs scripts from its own origin only.
//
// Every file is named for what is in it, so no cache (browser, proxy, CDN) can pair a stale frame with a script that
// has changed or a Mermaid file that is gone, and a deployer needs no cache rule for /mermaid/:
//   mermaid-<mermaid version>.min.js   the Mermaid build
//   frame-<hash>.js                    src/mermaid-frame/frame.js, hash of its bytes
//   frame-<hash>.html                  the frame page; its hash covers the two script names it carries, so it changes
//                                      whenever either script's name does
// The app learns the frame page's name from the build-time constant __MERMAID_FRAME_URL__ (`define`, below), which
// vite.config.js and vitest.config.js both set. The names are worked out once, when the config loads, so in
// `vite dev` the plugin watches frame.js and frame.html and restarts the dev server when either changes (which
// recomputes the names and the constant).
import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const fromRoot = (path) => fileURLToPath(new URL(path, import.meta.url));
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex').slice(0, 10);
const TYPES = { html: 'text/html; charset=utf-8', js: 'text/javascript' };

// Every file under /mermaid/: { name: Buffer }, and the frame page's URL. `frameJs` is for tests.
export function mermaidFrame({ frameJs = readFileSync(fromRoot('src/mermaid-frame/frame.js')) } = {}) {
    const version = JSON.parse(readFileSync(fromRoot('node_modules/mermaid/package.json'), 'utf8')).version;
    const mermaidName = `mermaid-${version}.min.js`;
    const scriptName = `frame-${hash(frameJs)}.js`;
    // frame.html is a template naming its two scripts as __MERMAID_FILE__ and __FRAME_JS__.
    const html = readFileSync(fromRoot('src/mermaid-frame/frame.html'), 'utf8')
        .replaceAll('__MERMAID_FILE__', mermaidName)
        .replaceAll('__FRAME_JS__', scriptName);
    const htmlName = `frame-${hash(html)}.html`;
    return {
        frameUrl: `/mermaid/${htmlName}`,
        served: {
            [htmlName]: Buffer.from(html),
            [scriptName]: Buffer.from(frameJs),
            [mermaidName]: readFileSync(fromRoot('node_modules/mermaid/dist/mermaid.min.js')),
        },
    };
}

const built = mermaidFrame();
export const mermaidFrameUrl = built.frameUrl;
// For Vite's and Vitest's `define`: the value is inlined as a string literal.
export const mermaidDefine = { __MERMAID_FRAME_URL__: JSON.stringify(mermaidFrameUrl) };

export function mermaidFiles() {
    const { served } = built;
    return {
        name: 'mermaid-files',
        configureServer(server) {
            const sources = [fromRoot('src/mermaid-frame/frame.js'), fromRoot('src/mermaid-frame/frame.html')];
            server.watcher.add(sources);
            server.watcher.on('change', (file) => {
                if (sources.includes(file)) server.restart();
            });
            server.middlewares.use('/mermaid', (req, res, next) => {
                const name = req.url.split('?')[0].slice(1);
                if (!Object.hasOwn(served, name)) return next();
                res.setHeader('Content-Type', TYPES[name.split('.').pop()]);
                res.end(served[name]);
            });
        },
        generateBundle() {
            for (const [name, source] of Object.entries(served)) {
                this.emitFile({ type: 'asset', fileName: `mermaid/${name}`, source });
            }
        },
    };
}
