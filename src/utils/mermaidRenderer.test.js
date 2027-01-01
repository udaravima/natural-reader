import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    renderDiagram, setLabelMode, getLabelMode, subscribeLabelMode, whenLabelModeKnown, LIMITS, __resetForTests,
} from './mermaidRenderer';

const SVG = '<svg xmlns="http://www.w3.org/2000/svg"></svg>';
const base = { theme: 'default', htmlLabels: false };

const iframes = () => [...document.querySelectorAll('iframe')];
const lastFrame = () => iframes().at(-1);

// Spy on the frame's postMessage the first time we see a frame, so the code under test posts into our spy.
const spies = new WeakMap();
function spyOf(el) {
    if (!spies.has(el)) spies.set(el, vi.spyOn(el.contentWindow, 'postMessage').mockImplementation(() => {}));
    return spies.get(el);
}
function say(el, data, source = el.contentWindow) {
    window.dispatchEvent(new MessageEvent('message', { data, source }));
}
const posts = (el) => spyOf(el).mock.calls.map((c) => c[0]);

// Start a request and bring its frame to `ready`; returns the promise and the frame element.
function start(req = { text: 'graph TD; A-->B', ...base }) {
    const p = renderDiagram(req);
    const el = lastFrame();
    spyOf(el);
    say(el, { type: 'ready' });
    return { p, el };
}
const ok = (el, i, extra = {}) => say(el, { type: 'result', id: posts(el)[i].id, svg: SVG, width: 100, height: 50, ...extra });

beforeEach(() => {
    vi.useFakeTimers();
    __resetForTests();
});
afterEach(() => {
    __resetForTests();
    vi.useRealTimers();
});

describe('mermaidRenderer', () => {
    it('builds a sandboxed, hidden, lazy frame and posts the render request once it is ready', async () => {
        expect(iframes()).toHaveLength(0);
        const { p, el } = start({ text: 'graph TD; A-->B', theme: 'dark', htmlLabels: true });
        expect(el.getAttribute('sandbox')).toBe('allow-scripts');
        // A name unique to this build's frame, so no cache can pair a stale frame with a Mermaid file that is gone.
        expect(el.getAttribute('src')).toMatch(/^\/mermaid\/frame-[0-9a-f]{10}\.html$/);
        expect(el.getAttribute('aria-hidden')).toBe('true');
        expect(el.tabIndex).toBe(-1);
        // Laid out at a real viewport size, but off-screen and unseen; never display:none (it breaks measuring).
        expect(el.style.position).toBe('fixed');
        expect(el.style.left).toBe('-10000px');
        expect(el.style.top).toBe('0px');
        expect(el.style.width).toBe('1200px');
        expect(el.style.height).toBe('800px');
        expect(el.style.visibility).toBe('hidden');
        expect(el.style.display).not.toBe('none');
        expect(posts(el)).toEqual([{ type: 'render', id: expect.any(String), kind: 'mermaid', text: 'graph TD; A-->B', theme: 'dark', htmlLabels: true }]);
        expect(spyOf(el).mock.calls[0][1]).toBe('*');
        ok(el, 0);
        await expect(p).resolves.toEqual({ svg: SVG, width: 100, height: 50 });
    });

    it('holds a request made before ready, and does not start its timer until it is posted', async () => {
        const p = renderDiagram({ text: 'a', ...base });
        const el = lastFrame();
        spyOf(el);
        vi.advanceTimersByTime(14000); // frame is slow to load, but under its own 15 s
        expect(posts(el)).toHaveLength(0);
        say(el, { type: 'ready' });
        expect(posts(el)).toHaveLength(1);
        vi.advanceTimersByTime(14000); // 28 s since the request, 14 s since the post
        ok(el, 0);
        await expect(p).resolves.toMatchObject({ svg: SVG });
    });

    it('fails everything waiting with kind timeout when the frame never says ready', async () => {
        const p = renderDiagram({ text: 'a', ...base });
        const p2 = renderDiagram({ text: 'b', ...base });
        const first = lastFrame();
        const caught = Promise.allSettled([p, p2]);
        vi.advanceTimersByTime(LIMITS.timeoutMs);
        const [a, b] = await caught;
        expect(a.reason.kind).toBe('timeout');
        expect(b.reason.kind).toBe('timeout');
        // Also what a tab opened before an upgrade sees (its frame page is gone): tells the person what to do.
        expect(a.reason.message).toBe('The diagram renderer did not start. If the app was just updated, reload the page.');
        expect(first.isConnected).toBe(false);
        renderDiagram({ text: 'c', ...base }).catch(() => {});
        expect(lastFrame()).not.toBe(first);
    });

    it('ignores a reply from a different source', async () => {
        const { p, el } = start();
        say(el, { type: 'result', id: posts(el)[0].id, svg: SVG, width: 1, height: 1 }, window);
        let settled = false;
        p.then(() => { settled = true; }, () => { settled = true; });
        await vi.advanceTimersByTimeAsync(10);
        expect(settled).toBe(false);
        ok(el, 0);
        await expect(p).resolves.toBeDefined();
    });

    it('ignores replies for an unknown id', async () => {
        const { p, el } = start();
        say(el, { type: 'result', id: 'nope', svg: SVG, width: 1, height: 1 });
        ok(el, 0);
        await expect(p).resolves.toMatchObject({ width: 100 });
    });

    it('fails kind frame when svg is not a string, or is over 5 MB, or a size is not a finite number', async () => {
        for (const bad of [{ svg: 42 }, { svg: 'x'.repeat(LIMITS.svgBytes + 1) }, { width: '100' }, { height: NaN }]) {
            __resetForTests();
            const { p, el } = start({ text: `t${Math.random()}`, ...base });
            const caught = p.catch((e) => e);
            ok(el, 0, bad);
            const err = await caught;
            expect(err.kind).toBe('frame');
        }
    });

    it('clamps width and height to 1..20000', async () => {
        const { p, el } = start();
        ok(el, 0, { width: 1e9, height: -5 });
        await expect(p).resolves.toMatchObject({ width: 20000, height: 1 });
    });

    it('rejects a frame error as kind diagram with the message cut to 500 characters', async () => {
        const { p, el } = start();
        const caught = p.catch((e) => e);
        say(el, { type: 'error', id: posts(el)[0].id, message: 'm'.repeat(900) });
        const err = await caught;
        expect(err.kind).toBe('diagram');
        expect(err.message).toBe('m'.repeat(500));
    });

    it('sends the second request only after the first reply, with unique ids', async () => {
        const { p, el } = start({ text: 'one', ...base });
        const p2 = renderDiagram({ text: 'two', ...base });
        expect(posts(el)).toHaveLength(1);
        ok(el, 0);
        await p;
        expect(posts(el)).toHaveLength(2);
        expect(posts(el)[1].id).not.toBe(posts(el)[0].id);
        expect(posts(el)[1].text).toBe('two');
        ok(el, 1);
        await expect(p2).resolves.toBeDefined();
    });

    it('times out after 15 s as kind timeout, tears the frame down, and the next request builds a new one', async () => {
        const { p, el } = start();
        const caught = p.catch((e) => e);
        vi.advanceTimersByTime(LIMITS.timeoutMs);
        expect((await caught).kind).toBe('timeout');
        expect(el.isConnected).toBe(false);
        renderDiagram({ text: 'again', ...base }).catch(() => {});
        expect(lastFrame()).not.toBe(el);
        expect(iframes()).toHaveLength(1);
    });

    it('remembers a timed-out diagram: the next request fails at once without posting, and retry really tries', async () => {
        const { p, el } = start({ text: 'slow', ...base });
        const caught = p.catch((e) => e);
        vi.advanceTimersByTime(LIMITS.timeoutMs);
        expect((await caught).kind).toBe('timeout');
        const frames = iframes().length;
        await expect(renderDiagram({ text: 'slow', ...base })).rejects.toMatchObject({ kind: 'timeout' });
        expect(iframes()).toHaveLength(frames); // no new frame, nothing posted
        expect(posts(el)).toHaveLength(1);
        // Another diagram is unaffected, and retry posts again.
        const retry = renderDiagram({ text: 'slow', ...base, retry: true });
        const el2 = lastFrame();
        spyOf(el2);
        say(el2, { type: 'ready' });
        expect(posts(el2)).toHaveLength(1);
        expect(posts(el2)[0].text).toBe('slow');
        ok(el2, 0);
        await expect(retry).resolves.toMatchObject({ svg: SVG });
        // The memory was cleared and the result cached.
        await expect(renderDiagram({ text: 'slow', ...base })).resolves.toMatchObject({ svg: SVG });
    });

    it('keeps queued requests after a timeout and sends them to the new frame', async () => {
        const { p, el } = start({ text: 'slow', ...base });
        const caught = p.catch((e) => e);
        const p2 = renderDiagram({ text: 'next', ...base });
        vi.advanceTimersByTime(LIMITS.timeoutMs);
        await caught;
        const el2 = lastFrame();
        expect(el2).not.toBe(el);
        spyOf(el2);
        say(el2, { type: 'ready' });
        expect(posts(el2)[0].text).toBe('next');
        ok(el2, 0);
        await expect(p2).resolves.toBeDefined();
    });

    it('treats a second load event as the frame having navigated: pending fails kind frame', async () => {
        const { p, el } = start();
        const caught = p.catch((e) => e);
        el.dispatchEvent(new Event('load')); // however many loads jsdom has already fired, one more per call
        el.dispatchEvent(new Event('load'));
        expect((await caught).kind).toBe('frame');
        expect(el.isConnected).toBe(false);
    });

    it('answers an identical request from the cache without posting again', async () => {
        const { p, el } = start({ text: 'same', ...base });
        ok(el, 0);
        await p;
        await expect(renderDiagram({ text: 'same', ...base })).resolves.toEqual({ svg: SVG, width: 100, height: 50 });
        expect(posts(el)).toHaveLength(1);
        // a different theme or label mode is a different drawing
        renderDiagram({ text: 'same', theme: 'dark', htmlLabels: false }).catch(() => {});
        expect(posts(el)).toHaveLength(2);
    });

    it('sends an SVG as one, keeps it apart from a diagram with the same text, and says whether it is covered', async () => {
        const { p, el } = start({ kind: 'svg', text: '<svg/>' });
        expect(posts(el)[0]).toMatchObject({ type: 'render', kind: 'svg', text: '<svg/>' });
        ok(el, 0, { covered: true });
        await expect(p).resolves.toEqual({ svg: SVG, width: 100, height: 50, covered: true });
        await expect(renderDiagram({ kind: 'svg', text: '<svg/>' })).resolves.toEqual({ svg: SVG, width: 100, height: 50, covered: true });
        const sent = posts(el).length;
        renderDiagram({ text: '<svg/>', ...base }).catch(() => {});
        expect(posts(el)).toHaveLength(sent + 1);
    });

    it('shares one cache entry between CRLF and LF text', async () => {
        const { p, el } = start({ text: 'A\r\nB', ...base });
        expect(posts(el)[0].text).toBe('A\nB');
        ok(el, 0);
        await p;
        await renderDiagram({ text: 'A\nB', ...base });
        expect(posts(el)).toHaveLength(1);
    });

    it('evicts the oldest entry when a 51st distinct one arrives', async () => {
        const { p, el } = start({ text: 'd0', ...base });
        ok(el, 0);
        await p;
        for (let i = 1; i <= 50; i++) {
            const q = renderDiagram({ text: `d${i}`, ...base });
            ok(el, i);
            await q;
        }
        expect(posts(el)).toHaveLength(51);
        await renderDiagram({ text: 'd50', ...base }); // newest still cached
        expect(posts(el)).toHaveLength(51);
        renderDiagram({ text: 'd0', ...base }).catch(() => {}); // oldest was evicted
        expect(posts(el)).toHaveLength(52);
    });

    it('evicts oldest entries until the total is under 20 MB', async () => {
        const big = 'x'.repeat(4 * 1024 * 1024);
        const { p, el } = start({ text: 'b0', ...base });
        ok(el, 0, { svg: big });
        await p;
        for (let i = 1; i <= 5; i++) {
            const q = renderDiagram({ text: `b${i}`, ...base });
            ok(el, i, { svg: big });
            await q;
        }
        // six 4 MB drawings = 24 MB: b0 was evicted, b5 is still there
        await renderDiagram({ text: 'b5', ...base });
        expect(posts(el)).toHaveLength(6);
        renderDiagram({ text: 'b0', ...base }).catch(() => {});
        expect(posts(el)).toHaveLength(7);
    });

    it('rejects blank text as "This diagram is empty." without creating a frame', async () => {
        const err = await renderDiagram({ text: '  \n', ...base }).catch((e) => e);
        expect(err.kind).toBe('diagram');
        expect(err.message).toBe('This diagram is empty.');
        expect(iframes()).toHaveLength(0);
    });
});

describe('label mode', () => {
    it('is unknown until set, and notifies subscribers until they unsubscribe', () => {
        expect(getLabelMode()).toBeNull();
        const cb = vi.fn();
        const off = subscribeLabelMode(cb);
        setLabelMode(true);
        expect(getLabelMode()).toBe(true);
        expect(cb).toHaveBeenCalledWith(true);
        off();
        setLabelMode(false);
        expect(cb).toHaveBeenCalledTimes(1);
    });

    it('whenLabelModeKnown gives false after 2 s if never set', async () => {
        const p = whenLabelModeKnown(2000);
        await vi.advanceTimersByTimeAsync(1999);
        let done = false;
        p.then(() => { done = true; });
        await Promise.resolve();
        expect(done).toBe(false);
        await vi.advanceTimersByTimeAsync(1);
        await expect(p).resolves.toBe(false);
    });

    it('whenLabelModeKnown resolves at once when already set, and as soon as it is set while waiting', async () => {
        setLabelMode(true);
        await expect(whenLabelModeKnown()).resolves.toBe(true);
        __resetForTests();
        const p = whenLabelModeKnown();
        setLabelMode(true);
        await expect(p).resolves.toBe(true);
    });
});
