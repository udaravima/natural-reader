import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import MobileBottomNav from './MobileBottomNav';
import { VOICE_BUTTONS } from '../lib/voiceButtons';
import * as signals from '../lib/voiceSignal';

const theme = { bgSecondary: '', border: '', hover: '', textSecondary: '', textMuted: '', voice: { disc: '#000', dot: '#111', icon: '#222', out: '#333', ink: '#444', page: '#555' } };
let frames, pills;
beforeEach(() => {
    frames = []; pills = [];
    const context = new Proxy({ canvas: { width: 100, height: 100 } }, {
        get: (own, key) => own[key] ?? (key === 'roundRect' ? (x, y, w) => { pills.push(w); } : () => {}),
        set: (own, key, value) => { own[key] = value; return true; },
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context);
    vi.stubGlobal('requestAnimationFrame', (f) => frames.push(f));
    vi.stubGlobal('cancelAnimationFrame', () => { frames = []; });
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const play = (count) => { for (let n = 0; n < count && frames.length; n++) { const f = frames.shift(); act(() => f(1000 + n * 16)); } };
const bar = (over = {}) => (
    <MobileBottomNav theme={theme} effectiveIsMobile hasDocument currentPage={2} numPages={9} currentSentenceIndex={0} textItems={['One.']}
        isPlaying={false} look={{ button: 'rings', movement: 1 }} handlePlayPause={vi.fn()} skipToNextSentence={vi.fn()}
        skipToPrevSentence={vi.fn()} goToNextPage={vi.fn()} goToPrevPage={vi.fn()} {...over} />
);

describe('MobileBottomNav', () => {
    it('reads and pauses from the picked look, under the same names, with the other controls beside it', () => {
        const handlePlayPause = vi.fn();
        const { rerender } = render(bar({ handlePlayPause }));
        fireEvent.click(screen.getByRole('button', { name: 'Read aloud' }));
        rerender(bar({ handlePlayPause, isPlaying: true }));
        fireEvent.click(screen.getByRole('button', { name: 'Pause reading' }));
        expect(handlePlayPause).toHaveBeenCalledTimes(2);
        for (const name of ['Previous page', 'Previous sentence', 'Next sentence', 'Next page']) expect(screen.getByRole('button', { name })).toBeEnabled();
    });

    // 320 px less the padding, the gaps and four buttons of 42.
    it.each(VOICE_BUTTONS.map((d) => [d.name, d]))('%s fits a small phone, and keeps no place for a stop button', (_, design) => {
        render(bar({ isPlaying: true, look: { button: design.id, movement: 1 } }));
        const { width, height } = screen.getByRole('button', { name: 'Pause reading' }).style;
        expect(parseFloat(width)).toBeLessThanOrEqual(120);
        expect(parseFloat(height)).toBeGreaterThanOrEqual(44);
        play(3);
        if (design.stop === 'in') expect(Math.max(...pills)).toBe(design.width + (design.end ?? 0));
    });

    it('moves to the clip that reads the page', async () => {
        const readClip = vi.spyOn(signals, 'readClip').mockResolvedValue({ level: [], beat: [], bands: [], count: 0 });
        render(bar({ isPlaying: true, look: { button: 'rings', movement: 1, player: { current: { src: 'blob:page', currentTime: 0, paused: false, ended: false } } } }));
        play(4);
        expect(readClip.mock.calls).toEqual([['blob:page']]);
    });
});
