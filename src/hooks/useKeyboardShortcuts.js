import { useEffect, useRef } from 'react';
import { SHORTCUTS } from '../constants';

/**
 * Registers global keyboard shortcuts for playback, navigation, and zoom.
 * Uses refs to avoid stale closures — the event listener is registered once
 * and always calls the latest callback versions.
 */
export function useKeyboardShortcuts({
    handlePlayPause,
    stopPlayback,
    skipToNextSentence,
    setCurrentSentenceIndex,
    goToNextPage,
    goToPrevPage,
    setScale,
    setDarkMode,
    setDistractionFree,
    numPages,
    viewMode,
}) {
    // Keep latest callbacks in refs to avoid stale closures
    const callbacksRef = useRef({});
    useEffect(() => {
        callbacksRef.current = {
            handlePlayPause,
            stopPlayback,
            skipToNextSentence,
            setCurrentSentenceIndex,
            goToNextPage,
            goToPrevPage,
            setScale,
            setDarkMode,
            setDistractionFree,
            numPages,
            viewMode,
        };
    });

    useEffect(() => {
        const handleKeyDown = (e) => {
            // Don't trigger shortcuts when typing in inputs
            const tag = e.target.tagName;
            if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
            // Nor inside a dialog (Settings), a menu (the chat's scope chip) or
            // anything marked data-own-keys (the chat's web offer card): Space
            // there presses its buttons, and Escape closes it or means nothing
            // to it, rather than stopping the narration.
            if (e.defaultPrevented || e.target.isContentEditable) return;
            if (e.key === ' ' && e.target.closest?.('button, [role="button"], [role="tab"], [role="switch"]')) return;
            if (e.target.closest?.('[role="dialog"], [role="menu"], [data-own-keys]')) return;

            const cb = callbacksRef.current;
            // Reader-only shortcuts (play/skip/page-nav) — dark-mode + zoom still
            // work everywhere. Only the reader view drives playback and page state;
            // in chat/admin/library/phone these keys must be inert, or (e.g.) Page-Up/Down
            // would silently move the hidden reader's page and it would jump on return.
            const inReader = cb.viewMode !== 'chat' && cb.viewMode !== 'admin' && cb.viewMode !== 'library' && cb.viewMode !== 'phone';

            switch (e.key) {
                case SHORTCUTS.PLAY_PAUSE:
                    if (!inReader) break;
                    e.preventDefault();
                    cb.handlePlayPause();
                    break;
                case SHORTCUTS.STOP:
                    if (!inReader) break;
                    cb.stopPlayback();
                    break;
                case SHORTCUTS.PREV_SENTENCE:
                    if (inReader && e.shiftKey) {
                        cb.setCurrentSentenceIndex(prev => Math.max(-1, prev - 1));
                    }
                    break;
                case SHORTCUTS.NEXT_SENTENCE:
                    if (inReader && e.shiftKey) {
                        cb.skipToNextSentence();
                    }
                    break;
                case SHORTCUTS.PREV_PAGE:
                    if (!inReader) break;
                    cb.goToPrevPage();
                    break;
                case SHORTCUTS.NEXT_PAGE:
                    if (!inReader) break;
                    cb.goToNextPage();
                    break;
                case SHORTCUTS.ZOOM_IN:
                    if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        cb.setScale(s => Math.min(3, s + 0.2));
                    }
                    break;
                case SHORTCUTS.ZOOM_OUT:
                    if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        cb.setScale(s => Math.max(0.5, s - 0.2));
                    }
                    break;
                case SHORTCUTS.TOGGLE_DARK:
                    if (e.ctrlKey || e.metaKey) {
                        e.preventDefault();
                        cb.setDarkMode(d => !d);
                    }
                    break;
                case SHORTCUTS.TOGGLE_DISTRACTION_FREE:
                    // Bare-key toggle (no modifier) — works in reader and chat
                    // since the chat list also benefits from a minimal frame.
                    if (!e.ctrlKey && !e.metaKey && !e.altKey && cb.setDistractionFree) {
                        e.preventDefault();
                        cb.setDistractionFree(v => !v);
                    }
                    break;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []); // Stable — uses refs for latest values
}
