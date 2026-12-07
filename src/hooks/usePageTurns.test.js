import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useState } from 'react';
import { usePageTurns } from './usePageTurns';

// The reader's page and sentence state, as App holds it, with the turn handlers on top.
function useReader(numPages, startPage = 1, startSentence = -1) {
    const [currentPage, setCurrentPage] = useState(startPage);
    const [currentSentenceIndex, setCurrentSentenceIndex] = useState(startSentence);
    const turns = usePageTurns({ currentPage, numPages, setCurrentPage, setCurrentSentenceIndex });
    // The paused "Next sentence" control (useTtsEngine's skipToNextSentence): one forward while a sentence is left.
    const skip = (length) => setCurrentSentenceIndex((i) => (i < length - 1 ? i + 1 : i));
    return { currentPage, currentSentenceIndex, skip, ...turns };
}

describe('usePageTurns', () => {
    it('Next Page from the last sentence opens the next page at its start, and Next then steps forward', () => {
        const { result } = renderHook(() => useReader(3, 1, 48));
        act(() => result.current.goToNextPage());
        expect(result.current.currentPage).toBe(2);
        expect(result.current.currentSentenceIndex).toBe(-1);
        // Next (sentence) now steps forward from the start of the shorter page 2, instead of doing nothing.
        act(() => result.current.skip(5));
        expect(result.current.currentSentenceIndex).toBe(0);
        act(() => result.current.goToNextPage());
        expect(result.current.currentPage).toBe(3);
        expect(result.current.currentSentenceIndex).toBe(-1);
    });

    it('goToPage (the page-number boxes, citations) sets the page and resets the sentence, even for the same page', () => {
        const { result } = renderHook(() => useReader(10, 1, 48));
        act(() => result.current.goToPage(7));
        expect(result.current.currentPage).toBe(7);
        expect(result.current.currentSentenceIndex).toBe(-1);
        act(() => result.current.skip(5));
        act(() => result.current.goToPage(7));
        expect(result.current.currentSentenceIndex).toBe(-1);
        // The next turn starts from the page picked by number, before any render caught up.
        act(() => { result.current.goToPage(2); result.current.goToNextPage(); });
        expect(result.current.currentPage).toBe(3);
    });

    it('Previous Page resets the sentence position too', () => {
        const { result } = renderHook(() => useReader(3, 3, 12));
        act(() => result.current.goToPrevPage());
        expect(result.current.currentPage).toBe(2);
        expect(result.current.currentSentenceIndex).toBe(-1);
    });

    it('does nothing at the ends, keeping the sentence position', () => {
        const last = renderHook(() => useReader(3, 3, 7));
        act(() => last.result.current.goToNextPage());
        expect(last.result.current.currentPage).toBe(3);
        expect(last.result.current.currentSentenceIndex).toBe(7);
        const first = renderHook(() => useReader(3, 1, 7));
        act(() => first.result.current.goToPrevPage());
        expect(first.result.current.currentPage).toBe(1);
        expect(first.result.current.currentSentenceIndex).toBe(7);
    });
});
