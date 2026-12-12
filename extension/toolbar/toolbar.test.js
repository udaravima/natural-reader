import { afterEach, expect, it, vi } from 'vitest';
import markup from './toolbar.html?raw';

afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

it('keeps a pending pause, replaces stale prefetch and releases completed audio', async () => {
    document.body.innerHTML = new DOMParser().parseFromString(markup, 'text/html').body.innerHTML;
    const audio = Object.assign(new EventTarget(), { play: vi.fn(async () => {}), pause: vi.fn() });
    vi.stubGlobal('Audio', class { constructor() { return audio; } });
    vi.stubGlobal('ResizeObserver', class { observe() {} });
    const revoke = vi.fn();
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { createObjectURL: () => 'blob:test', revokeObjectURL: revoke }));
    let resolveFirst;
    const pending = new Promise((resolve) => { resolveFirst = resolve; });
    const sendMessage = vi.fn()
        .mockResolvedValueOnce({ chunks: [['one'], ['two']] })
        .mockReturnValueOnce(pending)
        .mockResolvedValue({ ok: true, audio: 'YQ==' });
    vi.stubGlobal('chrome', { runtime: { sendMessage }, storage: {
        onChanged: { addListener: vi.fn(), removeListener: vi.fn() },
        session: { get: async () => ({ activeRead: location.hash.slice(1) }) },
        sync: { get: async () => ({}) } } });
    await import('./toolbar.js');
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
    const toggle = document.querySelector('[data-act=toggle]');
    toggle.click();
    resolveFirst({ ok: true, audio: 'YQ==' });
    await vi.waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(3));
    expect(audio.play).not.toHaveBeenCalled();
    toggle.click();
    expect(audio.play).toHaveBeenCalledTimes(1);
    const speed = document.querySelector('#speed');
    speed.value = '1.4';
    speed.dispatchEvent(new Event('input'));
    audio.onended();
    await vi.waitFor(() => expect(audio.play).toHaveBeenCalledTimes(2));
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ speed: 1.4, sentences: ['two'] }));
    expect(revoke).toHaveBeenCalledTimes(1);
    document.querySelector('[data-act=stop]').click();
    expect(revoke).toHaveBeenCalledTimes(2);
    expect(sendMessage).toHaveBeenLastCalledWith(expect.objectContaining({ type: 'read-aloud:stop' }));
});
