import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AUDIO_LIMIT, useOfflinePages } from './useOfflinePages';

function start(synthesize = vi.fn(async () => new Blob(['audio']))) {
    const release = vi.fn();
    const props = { owner: 'reader', fileName: 'sample.txt', docLoadId: 1, page: 1, server: true,
        ready: true, sentences: [['One.'], ['Two.']], timeout: 30, synthesize, release };
    return { ...renderHook(useOfflinePages, { initialProps: props }), props, release };
}

it('only saves by request, retains pages across navigation and deletes on demand', async () => {
    const { result, props, rerender, release } = start();
    expect(props.synthesize).not.toHaveBeenCalled();
    await act(() => result.current.save());
    rerender({ ...props, page: 2 });
    await act(() => result.current.save());
    expect(result.current.saved).toEqual([1, 2]);
    expect(result.current.used).toBe(20);
    act(() => result.current.clear());
    expect(result.current.used).toBe(0);
    expect(result.current.getPage(1)).toBeUndefined();
    expect(release).toHaveBeenCalledOnce();
});

it('keeps the clips of a long sentence together, each with its own time limit', async () => {
    const { result, props, rerender } = start(vi.fn(async (text) => new Blob([text])));
    rerender({ ...props, sentences: [['First half,', 'second half.'], [], ['Two.']] });
    await act(() => result.current.save());
    const texts = await Promise.all(result.current.getPage(1).map((said) => Promise.all(said.map((clip) => clip.text()))));
    expect(texts).toEqual([['First half,', 'second half.'], [], ['Two.']]);
    expect(new Set(props.synthesize.mock.calls.map(([, { signal }]) => signal)).size).toBe(3);
});

it('rejects a partial page over the limit without losing an earlier page', async () => {
    const { result, props, rerender } = start();
    await act(() => result.current.save());
    rerender({ ...props, page: 2, synthesize: async () => ({ size: AUDIO_LIMIT / 2 }) });
    await act(() => result.current.save());
    expect(result.current.used).toBe(10);
    expect(result.current.saved).toEqual([1]);
    expect(result.current.error).toMatch(/space/);
});

it.each([{ owner: null }, { owner: 'other' }, { docLoadId: 2 }, { speed: 2 }, { voice: 'new' }])(
    'drops saved clips on scope change %o', async change => {
        const { result, props, rerender, release } = start();
        await act(() => result.current.save());
        rerender({ ...props, ...change });
        expect(result.current.saved).toEqual([]);
        expect(release).toHaveBeenCalledOnce();
    });

it('aborts sign-out in flight and discards a late response', async () => {
    let finish;
    const synthesize = vi.fn(() => new Promise(resolve => { finish = resolve; }));
    const { result, props, rerender } = start(synthesize);
    let pending;
    act(() => { pending = result.current.save(); });
    rerender({ ...props, owner: null });
    expect(synthesize.mock.calls[0][1].signal.aborted).toBe(true);
    await act(async () => { finish(new Blob(['late'])); await pending; });
    expect(result.current.saved).toEqual([]);
    expect(result.current.canSave).toBe(false);
    expect(synthesize).toHaveBeenCalledOnce();
});

it('clears saved pages when another tab signs out or the browser leaves this page', async () => {
    const { result } = start();
    await act(() => result.current.save());
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: 'reader-sign-out' })); });
    expect(result.current.used).toBe(0);
    await act(() => result.current.save());
    act(() => { window.dispatchEvent(new Event('pagehide')); });
    expect(result.current.used).toBe(0);
});
