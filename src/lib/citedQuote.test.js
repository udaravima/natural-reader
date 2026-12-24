import { expect, it } from 'vitest';
import { quoteRange } from './citedQuote';

it('selects only a unique literal quote on this page', () => {
    const root = document.createElement('div');
    const quote = 'The keeper checks the weather.';
    root.textContent = 'First. ' + quote + ' Last.';
    expect(String(quoteRange(root, quote))).toBe(quote);
    expect(quoteRange(root, 'A different claim')).toBeNull();
    root.append(quote);
    expect(quoteRange(root, quote)).toBeNull();
});
