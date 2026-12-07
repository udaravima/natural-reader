import { useCallback } from 'react';
import { useLatest } from './useLatest';

// Every way of changing the reader's page by hand goes through here: Next / Previous Page (the arrows, the phone's
// bottom bar, the page keys) and goToPage (the page-number boxes, opening a library document or a citation). Each puts
// the sentence position back at the page's start (-1). Without that, the new page opened at the old sentence number
// ("49 / 56" on a short page), and Play could skip the page the reader asked for. Next / Previous at the first or last
// page does nothing; goToPage always sets (its callers check the number, and a document that is still opening may
// not have its page count yet).
// Narration moving on by itself is separate: useTtsEngine resets the position on its own.
export function usePageTurns({ currentPage, numPages, setCurrentPage, setCurrentSentenceIndex }) {
    const pageRef = useLatest(currentPage);
    const goToPage = useCallback((to) => {
        pageRef.current = to; // two quick turns before a render both count
        setCurrentPage(to);
        setCurrentSentenceIndex(-1);
    }, [pageRef, setCurrentPage, setCurrentSentenceIndex]);
    const turn = useCallback((to) => {
        if (to < 1 || to > numPages || to === pageRef.current) return;
        goToPage(to);
    }, [numPages, pageRef, goToPage]);
    const goToNextPage = useCallback(() => turn(pageRef.current + 1), [turn, pageRef]);
    const goToPrevPage = useCallback(() => turn(pageRef.current - 1), [turn, pageRef]);
    return { goToNextPage, goToPrevPage, goToPage };
}
