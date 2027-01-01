// Client for the sandboxed diagram renderer frame (`/mermaid/frame-<hash>.html`, see src/mermaid-frame/frame.js), for
// Mermaid diagrams and, with `kind: 'svg'`, for an SVG someone wrote.
// One frame per tab, built on the first request and kept. Requests go to it one at a time. The SVG that comes back
// is hostile text: this file only checks types and sizes and hands the string on untouched. It never parses it or
// puts it in the page; the caller shows it as an <img> from a blob: URL.
//
// Timers: the 15 s render timeout starts when a request is actually posted to the frame. Separately, the frame
// gets 15 s from its creation to post `ready`; if it doesn't, everything waiting fails with kind 'timeout'.

export const LIMITS = Object.freeze({
    svgBytes: 5 * 1024 * 1024,
    messageChars: 500,
    minSize: 1,
    maxSize: 20000,
    timeoutMs: 15000,
    cacheEntries: 50,
    cacheBytes: 20 * 1024 * 1024,
    labelModeWaitMs: 2000,
});

/* global __MERMAID_FRAME_URL__ */
const FRAME_URL = __MERMAID_FRAME_URL__; // /mermaid/frame-<hash>.html, set by vite.mermaid.js
const TOOK_TOO_LONG = 'The diagram took too long to draw.';
// Also what a tab opened before an upgrade sees: its frame page was replaced, and only a reload finds the new one.
const NOT_STARTED = 'The diagram renderer did not start. If the app was just updated, reload the page.';
const FRAME_LOST = 'The diagram renderer stopped working. Try again.';

let frame = null; // { el, ready, loads, readyTimer }
let current = null; // { req, timer }
let queue = [];
let nextId = 1;
let listening = false;
const cache = new Map(); // key -> { svg, width, height, bytes }; insertion order = oldest first
let cacheTotal = 0;
// Keys whose render timed out this session. A diagram that hung the renderer once would hang it on every remount
// (a page flip, scrolling back), and where the frame shares the page's thread each run can freeze the page for up
// to a full timeout. Only an explicit retry clears an entry.
const timedOut = new Set();
let labelMode = null;
const labelListeners = new Set();

function fail(kind, message) {
    return Object.assign(new Error(message), { kind });
}

function clamp(n) {
    return Math.min(LIMITS.maxSize, Math.max(LIMITS.minSize, n));
}

function cacheGet(key) {
    const hit = cache.get(key);
    if (!hit) return null;
    cache.delete(key);
    cache.set(key, hit);
    return hit;
}

const drawingOf = ({ svg, width, height, covered }) => ({ svg, width, height, ...(covered !== undefined && { covered }) });

function cachePut(key, value) {
    const old = cache.get(key);
    if (old) cacheTotal -= old.bytes;
    cache.delete(key);
    cache.set(key, value);
    cacheTotal += value.bytes;
    for (const [k, v] of cache) {
        if (cache.size <= LIMITS.cacheEntries && cacheTotal <= LIMITS.cacheBytes) break;
        if (k === key) break;
        cache.delete(k);
        cacheTotal -= v.bytes;
    }
}

function tearDown() {
    if (!frame) return;
    clearTimeout(frame.readyTimer);
    frame.el.remove();
    frame = null;
}

function settle(req, fn, value) {
    if (req.done) return;
    req.done = true;
    fn(value);
}

function endCurrent() {
    if (!current) return null;
    clearTimeout(current.timer);
    const { req } = current;
    current = null;
    return req;
}

// The frame is gone or untrustworthy: fail what is in flight, drop the frame, carry on with the queue on a new one.
function breakFrame(kind, message) {
    const req = endCurrent();
    tearDown();
    if (req) settle(req, req.reject, fail(kind, message));
    pump();
}

function onFrameMessage(event) {
    if (!frame || event.source !== frame.el.contentWindow) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;
    if (data.type === 'ready') {
        if (frame.ready) return;
        frame.ready = true;
        clearTimeout(frame.readyTimer);
        pump();
        return;
    }
    if (!current || data.id !== current.req.id) return;
    if (data.type === 'result') {
        const { svg, width, height } = data;
        const sized = (n) => typeof n === 'number' && Number.isFinite(n);
        const req = endCurrent();
        if (typeof svg !== 'string' || svg.length > LIMITS.svgBytes || !sized(width) || !sized(height)) {
            settle(req, req.reject, fail('frame', 'The diagram renderer sent back something unusable.'));
        } else {
            const value = { svg, width: clamp(width), height: clamp(height) };
            if (req.kind === 'svg') value.covered = data.covered === true;
            cachePut(req.key, { ...value, bytes: svg.length });
            settle(req, req.resolve, value);
        }
        pump();
    } else if (data.type === 'error') {
        const text = typeof data.message === 'string' ? data.message.slice(0, LIMITS.messageChars) : '';
        const req = endCurrent();
        settle(req, req.reject, fail('diagram', text || 'The diagram could not be drawn.'));
        pump();
    }
}

function buildFrame() {
    if (!listening) {
        window.addEventListener('message', onFrameMessage);
        listening = true;
    }
    const el = document.createElement('iframe');
    el.setAttribute('sandbox', 'allow-scripts'); // never allow-same-origin: the frame must stay in an opaque origin
    el.setAttribute('aria-hidden', 'true');
    el.tabIndex = -1;
    el.title = 'Diagram renderer';
    el.style.cssText = 'position:fixed;left:-10000px;top:0;width:1200px;height:800px;border:0;visibility:hidden';
    const f = { el, ready: false, loads: 0, readyTimer: null };
    el.addEventListener('load', () => {
        f.loads += 1;
        if (f.loads > 1 && frame === f) breakFrame('frame', FRAME_LOST);
    });
    f.readyTimer = setTimeout(() => {
        if (frame !== f) return;
        tearDown();
        const waiting = queue;
        queue = [];
        for (const req of waiting) settle(req, req.reject, fail('timeout', NOT_STARTED));
    }, LIMITS.timeoutMs);
    frame = f;
    el.src = FRAME_URL;
    document.body.appendChild(el);
}

function pump() {
    while (!current && queue.length) {
        const req = queue[0];
        const hit = cacheGet(req.key);
        if (hit) {
            queue.shift();
            settle(req, req.resolve, drawingOf(hit));
            continue;
        }
        if (!frame) buildFrame();
        if (!frame.ready) return;
        queue.shift();
        const timer = setTimeout(() => {
            if (!current || current.req !== req) return;
            timedOut.add(req.key);
            breakFrame('timeout', TOOK_TOO_LONG);
        }, LIMITS.timeoutMs);
        current = { req, timer };
        frame.el.contentWindow.postMessage(
            { type: 'render', id: req.id, kind: req.kind, text: req.text, theme: req.theme, htmlLabels: req.htmlLabels }, '*');
    }
}

// `retry` forgets a remembered timeout for this diagram and really tries again.
export function renderDiagram({ kind = 'mermaid', text, theme = 'default', htmlLabels, retry = false } = {}) {
    const clean = String(text ?? '').replace(/\r\n/g, '\n').trim();
    if (!clean) return Promise.reject(fail('diagram', 'This diagram is empty.'));
    const key = `${kind}|${theme}|${htmlLabels ? 1 : 0}|${clean}`;
    const hit = cacheGet(key);
    if (hit) return Promise.resolve(drawingOf(hit));
    if (retry) timedOut.delete(key);
    else if (timedOut.has(key)) return Promise.reject(fail('timeout', TOOK_TOO_LONG));
    return new Promise((resolve, reject) => {
        queue.push({ id: `d${nextId++}`, key, kind, text: clean, theme, htmlLabels: !!htmlLabels, resolve, reject, done: false });
        pump();
    });
}

export function setLabelMode(htmlLabels) {
    labelMode = !!htmlLabels;
    for (const cb of [...labelListeners]) cb(labelMode);
}

export function getLabelMode() {
    return labelMode;
}

export function subscribeLabelMode(cb) {
    labelListeners.add(cb);
    return () => labelListeners.delete(cb);
}

// The label style comes from the server's settings. Wait for it, but never hold a drawing for more than `ms`.
export function whenLabelModeKnown(ms = LIMITS.labelModeWaitMs) {
    if (labelMode !== null) return Promise.resolve(labelMode);
    return new Promise((resolve) => {
        let off = () => {};
        const timer = setTimeout(() => { off(); resolve(false); }, ms);
        off = subscribeLabelMode((value) => { clearTimeout(timer); off(); resolve(value); });
    });
}

export function __resetForTests() {
    clearTimeout(current?.timer);
    current = null;
    queue = [];
    tearDown();
    if (listening) window.removeEventListener('message', onFrameMessage);
    listening = false;
    cache.clear();
    cacheTotal = 0;
    timedOut.clear();
    labelMode = null;
    labelListeners.clear();
    nextId = 1;
}
