import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useReaderMediaSession } from './useReaderMediaSession';

const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
afterEach(() => {
    vi.unstubAllGlobals();
    if (original) Object.defineProperty(navigator, 'mediaSession', original);
    else delete navigator.mediaSession;
});

function setup(unsupported) {
    const handlers = {};
    const session = {
        setActionHandler(action, handler) {
            if (action === unsupported) throw new DOMException('Unsupported', 'NotSupportedError');
            handlers[action] = handler;
        },
    };
    Object.defineProperty(navigator, 'mediaSession', { value: session, configurable: true });
    vi.stubGlobal('MediaMetadata', class { constructor(data) { Object.assign(this, data); } });
    const props = { active: true, playing: true, toggle: vi.fn(), stop: vi.fn() };
    const hook = renderHook(useReaderMediaSession, { initialProps: props });
    return { ...hook, props, handlers, session };
}

it('honours explicit actions without toggling the wrong way and releases the session on handoff', () => {
    const { props, handlers, session, rerender } = setup();
    expect(session.metadata.title).toBe('Natural Reader');
    expect(session.playbackState).toBe('playing');
    act(() => handlers.play());
    expect(props.toggle).not.toHaveBeenCalled();
    act(() => handlers.pause());
    expect(props.toggle).toHaveBeenCalledTimes(1);
    const toggle = vi.fn();
    rerender({ ...props, playing: false, toggle });
    expect(session.playbackState).toBe('paused');
    act(() => handlers.pause());
    expect(toggle).not.toHaveBeenCalled();
    act(() => handlers.play());
    expect(toggle).toHaveBeenCalledOnce();
    act(() => handlers.stop());
    expect(props.stop).toHaveBeenCalledOnce();
    rerender({ ...props, active: false });
    expect(session.playbackState).toBe('none');
    expect(session.metadata).toBeNull();
    expect(handlers).toEqual({ play: null, pause: null, stop: null });
});

it('keeps pause and play when stop is unsupported and unregisters on unmount', () => {
    const { handlers, unmount, props } = setup('stop');
    act(() => handlers.pause());
    expect(props.toggle).toHaveBeenCalledOnce();
    unmount();
    expect(handlers).toEqual({ pause: null, play: null });
});
