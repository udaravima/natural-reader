/**
 * Bringing what a press opened to the person who pressed. Something that opens below the edge of the screen looks like
 * a button that did nothing, so people press it again (Add profile, December 2026).
 */

export const calm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
/** A mouse or a trackpad: putting the cursor in a field doesn't bring a keyboard up over half the screen. */
export const finePointer = () => Boolean(window.matchMedia?.('(pointer: fine)').matches);

/**
 * Scroll `el` into view, no further than needed (one too tall for the screen: to its top), and focus `focus`: an
 * element, or true for `el` itself.
 */
export function reveal(el, { focus = null, block = 'nearest', jump = false } = {}) {
    (focus === true ? el : focus)?.focus({ preventScroll: true });
    el?.scrollIntoView?.({ block, behavior: jump || calm() ? 'auto' : 'smooth' });
}

const ACTS = ['wheel', 'touchmove', 'pointerdown', 'keydown'];

/**
 * Keep `find()` in view while `root` is still filling in, for `ms` milliseconds or until the person scrolls, presses or
 * types: from then on the screen is theirs. Returns a function that stops it.
 */
export function revealWhileLoading(root, find, { ms = 2000, ...how } = {}) {
    const show = () => reveal(find(), how);
    const changes = new MutationObserver(show);
    const stop = () => {
        changes.disconnect();
        clearTimeout(timer);
        ACTS.forEach((act) => window.removeEventListener(act, stop, true));
    };
    const timer = setTimeout(stop, ms);
    changes.observe(root, { childList: true, subtree: true, characterData: true });
    ACTS.forEach((act) => window.addEventListener(act, stop, { capture: true, passive: true }));
    show();
    return stop;
}
