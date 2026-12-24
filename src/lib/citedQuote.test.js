import { expect, it, vi } from 'vitest';
import { highlightQuote, quoteRange } from './citedQuote';

it('selects only a unique literal quote on this page', () => {
    const root = document.createElement('div');
    const quote = 'The keeper checks the weather.';
    root.textContent = 'First. ' + quote + ' Last.';
    expect(String(quoteRange(root, quote))).toBe(quote);
    expect(quoteRange(root, 'A different claim')).toBeNull();
    root.append(quote);
    expect(quoteRange(root, quote)).toBeNull();
});

it('waits for the cited PDF page, scrolls once and removes stale highlights', async () => {
    const root = document.createElement('div');
    root.className = 'textLayer';
    root.dataset.page = '2';
    const quote = 'The timing diagram is required.';
    root.textContent = quote;
    root.scrollIntoView = vi.fn();
    const highlights = new Map();
    vi.stubGlobal('CSS', { highlights });
    vi.stubGlobal('Highlight', class { constructor(range) { this.range = range; } });
    let cleanup;
    try {
        cleanup = highlightQuote(root, quote, 3);
        expect(highlights.size).toBe(0);
        root.dataset.page = '3';
        root.textContent = 'Read this. ' + quote;
        await Promise.resolve();
        expect(String(highlights.get('cited-quote').range)).toBe(quote);
        root.append(quote);
        await Promise.resolve();
        expect(highlights.size).toBe(0);
        root.textContent = quote;
        await Promise.resolve();
        expect(root.scrollIntoView).toHaveBeenCalledTimes(1);
    } finally {
        cleanup?.();
        vi.unstubAllGlobals();
    }
    root.textContent = quote;
    await Promise.resolve();
    expect(highlights.size).toBe(0);
});
