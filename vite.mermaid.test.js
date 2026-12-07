import { describe, it, expect } from 'vitest';
import { Buffer } from 'node:buffer';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { mermaidFrame, mermaidFiles, mermaidFrameUrl } from './vite.mermaid.js';

const CSP = `content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'"`;

describe('mermaid frame files', () => {
    const { served } = mermaidFrame();

    it('names the frame and its script by their content, under /mermaid/', () => {
        const names = Object.keys(served);
        const html = names.find((n) => /^frame-[0-9a-f]{10}\.html$/.test(n));
        const js = names.find((n) => /^frame-[0-9a-f]{10}\.js$/.test(n));
        expect(html).toBeTruthy();
        expect(js).toBeTruthy();
        expect(mermaidFrameUrl).toBe(`/mermaid/${html}`);
        expect(names.some((n) => /^mermaid-[0-9][^/]*\.min\.js$/.test(n))).toBe(true);
        expect(names).not.toContain('frame.html');
        expect(names).not.toContain('frame.js');
    });

    it('the built frame loads exactly the versioned Mermaid file and the hashed script, keeping its CSP', () => {
        const html = served[mermaidFrameUrl.slice('/mermaid/'.length)].toString();
        const srcs = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
        const names = Object.keys(served);
        expect(srcs).toHaveLength(2);
        expect(srcs[0]).toMatch(/^mermaid-[0-9][^/]*\.min\.js$/);
        expect(srcs[1]).toMatch(/^frame-[0-9a-f]{10}\.js$/);
        for (const src of srcs) expect(names).toContain(src);
        expect(html).not.toContain('__');
        expect(html).toContain(CSP);
    });

    it('the script is served unchanged and a changed script gets a new name', () => {
        const js = Object.keys(served).find((n) => /^frame-.*\.js$/.test(n));
        expect(served[js].equals(readFileSync(resolve('src/mermaid-frame/frame.js')))).toBe(true);
        const other = mermaidFrame({ frameJs: Buffer.from('// changed') });
        expect(Object.keys(other.served).filter((n) => n.endsWith('.js') && n.startsWith('frame-'))).not.toContain(js);
        expect(other.frameUrl).not.toBe(mermaidFrameUrl);
    });

    it('the plugin emits every served file under mermaid/ in a build', () => {
        const emitted = [];
        mermaidFiles().generateBundle.call({ emitFile: (f) => emitted.push(f.fileName) });
        expect(emitted.sort()).toEqual(Object.keys(served).map((n) => `mermaid/${n}`).sort());
    });

    it('the dev server watches the two frame sources and restarts when either changes', () => {
        const watched = [];
        let onChange;
        let restarts = 0;
        mermaidFiles().configureServer({
            middlewares: { use() {} },
            watcher: { add: (files) => watched.push(...files), on: (event, fn) => { if (event === 'change') onChange = fn; } },
            restart: () => { restarts += 1; },
        });
        expect(watched.map((f) => f.split('/').pop()).sort()).toEqual(['frame.html', 'frame.js']);
        onChange(watched.find((f) => f.endsWith('frame.js')));
        expect(restarts).toBe(1);
        onChange('/somewhere/else.js');
        expect(restarts).toBe(1);
    });

    it('the dev middleware answers the hashed names and passes anything else on', () => {
        let handler;
        mermaidFiles().configureServer({ middlewares: { use: (path, fn) => { handler = fn; } }, watcher: { add() {}, on() {} }, restart() {} });
        const call = (url) => {
            const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, end(b) { this.body = b; } };
            let passed = false;
            handler({ url }, res, () => { passed = true; });
            return { res, passed };
        };
        const hit = call(mermaidFrameUrl.slice('/mermaid'.length));
        expect(hit.passed).toBe(false);
        expect(hit.res.headers['Content-Type']).toBe('text/html; charset=utf-8');
        expect(hit.res.body.toString()).toContain('<script src="frame-');
        expect(call('/frame.html').passed).toBe(true);
    });
});
