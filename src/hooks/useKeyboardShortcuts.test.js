import { describe, it, expect, vi, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useKeyboardShortcuts } from './useKeyboardShortcuts';
import { SHORTCUTS } from '../constants';

// Settings is a dialog over the reader now, so the reader's keys are live
// underneath it: Space must press the dialog's button, not toggle the
// narration, and Escape must close the dialog, not stop the narration.
describe('useKeyboardShortcuts inside a dialog', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    const mount = () => {
        const cb = { handlePlayPause: vi.fn(), stopPlayback: vi.fn(), skipToNextSentence: vi.fn(),
            setCurrentSentenceIndex: vi.fn(), setCurrentPage: vi.fn(), goToNextPage: vi.fn(), goToPrevPage: vi.fn(), setScale: vi.fn(), setDarkMode: vi.fn(),
            setDistractionFree: vi.fn(), numPages: 3, viewMode: 'reader' };
        renderHook(() => useKeyboardShortcuts(cb));
        return cb;
    };
    const press = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));

    it('Space and Escape inside a dialog leave the narration alone', () => {
        const cb = mount();
        document.body.innerHTML = '<div role="dialog"><button id="b">x</button></div>';
        const b = document.getElementById('b');
        press(b, ' ');
        press(b, 'Escape');
        expect(cb.handlePlayPause).not.toHaveBeenCalled();
        expect(cb.stopPlayback).not.toHaveBeenCalled();
    });

    it('outside a dialog, Space still plays and pauses', () => {
        const cb = mount();
        document.body.innerHTML = '<button id="b">x</button>';
        press(document.getElementById('b'), ' ');
        expect(cb.handlePlayPause).toHaveBeenCalledTimes(1);
    });
});

// A menu (the chat's scope chip) uses Space to pick and Escape to close, like a dialog.
describe('useKeyboardShortcuts inside a menu', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    const press = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const mount = () => {
        const cb = { handlePlayPause: vi.fn(), stopPlayback: vi.fn(), skipToNextSentence: vi.fn(),
            setCurrentSentenceIndex: vi.fn(), setCurrentPage: vi.fn(), goToNextPage: vi.fn(), goToPrevPage: vi.fn(), setScale: vi.fn(), setDarkMode: vi.fn(),
            setDistractionFree: vi.fn(), numPages: 3, viewMode: 'reader' };
        renderHook(() => useKeyboardShortcuts(cb));
        return cb;
    };

    it('Space and Escape inside a menu leave the narration alone, and Space keeps its default', () => {
        const cb = mount();
        document.body.innerHTML = '<div role="menu"><button role="menuitem" id="i">x</button></div>';
        const item = document.getElementById('i');
        expect(press(item, ' ')).toBe(true);        // not preventDefault()ed: the button still clicks
        press(item, 'Escape');
        expect(cb.handlePlayPause).not.toHaveBeenCalled();
        expect(cb.stopPlayback).not.toHaveBeenCalled();
    });

    it('a plain toolbar button still plays and pauses on Space', () => {
        const cb = mount();
        document.body.innerHTML = '<div role="toolbar"><button id="b">x</button></div>';
        press(document.getElementById('b'), ' ');
        expect(cb.handlePlayPause).toHaveBeenCalledTimes(1);
    });
});

// A control that keeps its own keys opts out with data-own-keys (the chat's web offer card):
// the marked element and everything inside it are skipped, and nothing else is.
describe('useKeyboardShortcuts inside a data-own-keys region', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    const press = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    const mount = () => {
        const cb = { handlePlayPause: vi.fn(), stopPlayback: vi.fn(), skipToNextSentence: vi.fn(),
            setCurrentSentenceIndex: vi.fn(), setCurrentPage: vi.fn(), goToNextPage: vi.fn(), goToPrevPage: vi.fn(), setScale: vi.fn(), setDarkMode: vi.fn(),
            setDistractionFree: vi.fn(), numPages: 3, viewMode: 'reader' };
        renderHook(() => useKeyboardShortcuts(cb));
        return cb;
    };

    it('Space and Escape inside the region leave the narration alone, and Space keeps its default', () => {
        const cb = mount();
        document.body.innerHTML = '<div data-own-keys><p><button id="b">x</button></p></div>';
        const b = document.getElementById('b');
        expect(press(b, ' ')).toBe(true);
        press(b, 'Escape');
        expect(cb.handlePlayPause).not.toHaveBeenCalled();
        expect(cb.stopPlayback).not.toHaveBeenCalled();
    });

    it('a sibling of the region is not exempt', () => {
        const cb = mount();
        document.body.innerHTML = '<div data-own-keys></div><button id="b">x</button>';
        press(document.getElementById('b'), ' ');
        expect(cb.handlePlayPause).toHaveBeenCalledTimes(1);
    });
});

// The reader's keys are inert in every other view: the Phone lines page (viewMode 'phone') has buttons Space presses,
// and its Escape and Page keys mean nothing to a reader that is hidden.
describe('useKeyboardShortcuts on the phone view', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    it('Space, Escape and PageDown do not reach the reader', () => {
        const cb = { handlePlayPause: vi.fn(), stopPlayback: vi.fn(), skipToNextSentence: vi.fn(),
            setCurrentSentenceIndex: vi.fn(), setCurrentPage: vi.fn(), goToNextPage: vi.fn(), goToPrevPage: vi.fn(), setScale: vi.fn(), setDarkMode: vi.fn(),
            setDistractionFree: vi.fn(), numPages: 3, viewMode: 'phone' };
        renderHook(() => useKeyboardShortcuts(cb));
        document.body.innerHTML = '<button id="b">Save line</button>';
        const b = document.getElementById('b');
        for (const key of [' ', 'Escape', 'PageDown']) {
            b.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
        }
        expect(cb.handlePlayPause).not.toHaveBeenCalled();
        expect(cb.stopPlayback).not.toHaveBeenCalled();
        expect(cb.goToNextPage).not.toHaveBeenCalled();
        expect(cb.goToPrevPage).not.toHaveBeenCalled();
    });
});

// Page keys go through the same turn handlers as the on-screen buttons, so they can't disagree about the sentence
// position (they used to keep the old one).
describe('useKeyboardShortcuts page keys', () => {
    afterEach(() => { document.body.innerHTML = ''; });

    it('the page keys call the shared page-turn handlers, not setCurrentPage', () => {
        const cb = { handlePlayPause: vi.fn(), stopPlayback: vi.fn(), skipToNextSentence: vi.fn(),
            setCurrentSentenceIndex: vi.fn(), setCurrentPage: vi.fn(), goToNextPage: vi.fn(), goToPrevPage: vi.fn(),
            setScale: vi.fn(), setDarkMode: vi.fn(), setDistractionFree: vi.fn(), numPages: 3, viewMode: 'reader' };
        renderHook(() => useKeyboardShortcuts(cb));
        const press = (key) => document.body.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        press(SHORTCUTS.NEXT_PAGE);
        expect(cb.goToNextPage).toHaveBeenCalledTimes(1);
        press(SHORTCUTS.PREV_PAGE);
        expect(cb.goToPrevPage).toHaveBeenCalledTimes(1);
        expect(cb.setCurrentPage).not.toHaveBeenCalled();
    });
});
