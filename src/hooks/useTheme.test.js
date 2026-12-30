import { describe, it, expect } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useTheme } from './useTheme';

const root = document.documentElement;

describe('useTheme', () => {
    it('names the look on screen, following day and night in the combined one, and leaves Classic untouched', () => {
        const { rerender, result, unmount } = renderHook(([dark, look]) => useTheme(dark, look), { initialProps: [false, 'both'] });
        expect({ ...root.dataset }).toEqual({ look: 'both', palette: 'polarbear', theme: 'light' });
        const day = result.current.voice;
        rerender([true, 'both']);
        expect({ ...root.dataset }).toEqual({ look: 'both', palette: 'blackforest', theme: 'dark' });
        expect(result.current.voice).not.toEqual(day);
        rerender([true, 'classic']);
        expect({ ...root.dataset }).toEqual({});
        expect(result.current.voice.disc).toBe('#114f48');
        unmount();
    });
});
