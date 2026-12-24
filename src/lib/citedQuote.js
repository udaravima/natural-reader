// The quotation is a navigation hint only. Match the rendered page literally,
// with no fuzzy matching or fallback to another page or document.
export function quoteRange(root, quote) {
    if (!root || !quote || quote.length < 12 || quote.length > 400) return null;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let range = null;
    while (walker.nextNode()) {
        const node = walker.currentNode;
        const start = node.data.indexOf(quote);
        if (start < 0) continue;
        if (range || node.data.indexOf(quote, start + 1) >= 0) return null;
        range = document.createRange();
        range.setStart(node, start);
        range.setEnd(node, start + quote.length);
    }
    return range;
}

export function highlightQuote(root, quote, page) {
    if (!root || !globalThis.CSS?.highlights || !globalThis.Highlight) return;
    let scrolled = false;
    const paint = () => {
        CSS.highlights.delete('cited-quote');
        if (root.classList.contains('textLayer') && root.dataset.page !== String(page)) return;
        const range = quoteRange(root, quote);
        if (!range) return;
        CSS.highlights.set('cited-quote', new Highlight(range));
        if (!scrolled) {
            range.startContainer.parentElement.scrollIntoView({ block: 'center' });
            scrolled = true;
        }
    };
    paint();
    // PDF spans and Markdown blocks can finish rendering after page navigation.
    const observer = new MutationObserver(paint);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => {
        observer.disconnect();
        CSS.highlights.delete('cited-quote');
    };
}
