import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
});

it('aborts the pending read on stop and ignores late requests from a replaced tab', async () => {
    const onMessage = vi.fn();
    const sender = { id: 'reader', url: 'chrome-extension://reader/toolbar/toolbar.html' };
    let activeRead = 'first';
    const session = {
        get: async () => ({ activeRead }),
        remove: async (keys) => { if (keys.includes('activeRead')) activeRead = undefined; },
    };
    const storage = { get: async () => ({}) };
    vi.stubGlobal('chrome', {
        runtime: {
            id: 'reader', getURL: () => 'chrome-extension://reader/',
            onMessage: { addListener: onMessage }, onInstalled: { addListener: vi.fn() },
        },
        contextMenus: { onClicked: { addListener: vi.fn() } },
        storage: { session, local: storage, sync: storage },
    });
    const fetch = vi.fn((url, { signal }) => new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
    }));
    vi.stubGlobal('fetch', fetch);
    await import('./background.js');
    const handle = onMessage.mock.calls[0][0];
    const request = (sid) => new Promise((resolve) => {
        handle({ type: 'read-aloud:synthesize', sid, sentences: ['Hello'] }, sender, resolve);
    });
    const pending = request(activeRead);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(1));
    const stop = (sid) => new Promise((resolve) => {
        handle({ type: 'read-aloud:stop', sid }, sender, resolve);
    });
    const stopped = stop('first');
    const delayed = request('first');
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect((await pending).ok).toBe(false);
    expect((await stopped).ok).toBe(true);
    expect(activeRead).toBeUndefined();
    expect((await delayed).ok).toBe(false);
    activeRead = 'second';
    await stop('first');
    expect(activeRead).toBe('second');
    expect((await request('first')).ok).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(1);
});
