import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import ReadAloudBubble from './ReadAloudBubble';
import { VOICE_BUTTONS } from '../../lib/voiceButtons';
import * as signals from '../../lib/voiceSignal';

const voice = { disc: '#000', dot: '#111', icon: '#222', out: '#333', ink: '#444', page: '#555' };
const theme = { border: '', bgSecondary: '', text: '', voice };
let frames, drawn, reduce;

// jsdom has no canvas: one that counts what is drawn and keeps the colours it was drawn in.
beforeEach(() => {
    frames = []; reduce = false; drawn = { fills: 0, colours: new Set() };
    const context = new Proxy({ canvas: { width: 100, height: 100 } }, {
        get: (own, key) => own[key] ?? (key === 'fill' ? () => { drawn.fills++; } : () => {}),
        set: (own, key, value) => { if (key === 'fillStyle') drawn.colours.add(value); else own[key] = value; return true; },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    vi.stubGlobal('requestAnimationFrame', (f) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
    vi.stubGlobal('matchMedia', () => ({ matches: reduce }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

/** Draws up to `count` frames 16 ms apart; how many it was asked for. */
const play = (count) => {
    let n = 0;
    for (; n < count && frames.length; n++) { const f = frames.shift(); act(() => f(1000 + n * 16)); }
    return n;
};

describe('ReadAloudBubble', () => {
    it.each(VOICE_BUTTONS.map((d) => [d.name, d]))('%s draws, pauses and stops', (_, design) => {
        const onToggle = vi.fn(), onStop = vi.fn();
        render(<ReadAloudBubble theme={theme} look={{ button: design.id, movement: 1 }} onToggle={onToggle} onStop={onStop} />);
        expect(play(120)).toBe(120);
        expect(drawn.fills).toBeGreaterThan(100);
        expect(drawn.colours.has('undefined') || drawn.colours.has(undefined)).toBe(false);
        fireEvent.click(screen.getByRole('button', { name: 'Pause the read-aloud' }));
        fireEvent.click(screen.getByRole('button', { name: 'Stop the read-aloud' }));
        expect([onToggle, onStop].map((f) => f.mock.calls.length)).toEqual([1, 1]);
    });

    it('draws no more once paused and settled, and wakes on resume', () => {
        const bubble = (paused) => <ReadAloudBubble theme={theme} look={{ button: 'rings', movement: 1 }} paused={paused} />;
        const { rerender } = render(bubble(false));
        play(10);
        rerender(bubble(true));
        expect(play(1000)).toBeLessThan(200);
        rerender(bubble(false));
        expect(play(50)).toBe(50);
    });

    it.each([['the slider at Still', 0, false], ['a device that asks for less motion', 1, true]])('is a still picture with %s', (_, movement, less) => {
        reduce = less;
        render(<ReadAloudBubble theme={theme} look={{ button: 'fireflies', movement }} />);
        expect(play(1000)).toBeLessThan(12);
        expect(drawn.fills).toBeGreaterThan(50);
    });

    it('reads each clip of the player once, and goes on without one it can\'t read', async () => {
        const readClip = vi.spyOn(signals, 'readClip').mockRejectedValue(new Error('blocked'));
        const player = { current: { src: 'blob:one', currentTime: 0, paused: false, ended: false } };
        render(<ReadAloudBubble theme={theme} look={{ button: 'pulse', movement: 1, player }} />);
        play(5);
        await act(async () => {});
        expect(play(60)).toBe(60);
        player.current.src = 'blob:two';
        play(5);
        expect(readClip.mock.calls).toEqual([['blob:one'], ['blob:two']]);
    });

    it('moves while the browser itself speaks, which plays nothing on the player', () => {
        const speech = { speaking: false };
        vi.stubGlobal('speechSynthesis', speech);
        const step = vi.fn();
        vi.spyOn(signals, 'createSignal').mockReturnValue({ t: 7, dt: 0, on: 1, level: 0, beat: 0, bands: new Float32Array(12), ahead: () => 0, step });
        render(<ReadAloudBubble theme={theme} look={{ button: 'pulse', movement: 1, player: { current: { src: '', paused: true, ended: false } } }} />);
        play(1);
        expect(step.mock.lastCall[1]).toMatchObject({ speaking: true, now: null });      // not a word yet
        speech.speaking = true;
        play(1);
        expect(step.mock.lastCall[1]).toMatchObject({ speaking: true, now: 7 });
    });

    it('falls back to the first look for a stored name it doesn\'t know', () => {
        render(<ReadAloudBubble theme={theme} look={{ button: 'gone', movement: 1 }} />);
        expect(screen.getByRole('button', { name: 'Pause the read-aloud' })).toHaveStyle({ width: '68px' });
    });
});
