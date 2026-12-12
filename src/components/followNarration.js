// Move only when the next spoken line would be outside the comfortable reading area.
export function followNarration(node) {
    const pane = node?.closest('[data-reading-pane]');
    if (!pane) return;
    const bounds = pane.getBoundingClientRect();
    const line = node.getBoundingClientRect();
    const margin = Math.min(48, bounds.height * 0.12);
    if (line.top >= bounds.top + margin && line.bottom <= bounds.bottom - margin) return;
    const tall = line.height > bounds.height - margin * 2;
    pane.scrollBy?.({
        top: line.top - bounds.top - (tall ? margin : bounds.height * 0.35),
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
    });
}
