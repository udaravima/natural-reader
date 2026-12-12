import { describe, it, expect } from 'vitest';
import { estimateTokens, truncationMessage } from './inference';

describe('estimateTokens', () => {
    it('is zero for an empty array', () => {
        expect(estimateTokens([])).toBe(0);
    });
    it('approximates four characters per token', () => {
        expect(estimateTokens(['a'.repeat(400)])).toBe(100);
    });
    it('sums across entries and ignores non-strings', () => {
        expect(estimateTokens(['a'.repeat(8), null, undefined, 'b'.repeat(4)])).toBe(3);
    });
});

describe('truncationMessage', () => {
    it('is null when the model stopped normally', () => {
        expect(truncationMessage({ doneReason: 'stop', promptEvalCount: 10, evalCount: 5 })).toBeNull();
    });
    it('is null when there are no stats at all', () => {
        expect(truncationMessage(null)).toBeNull();
        expect(truncationMessage(undefined)).toBeNull();
    });
    it('names the prompt, reply, and total when a length limit is reached', () => {
        const msg = truncationMessage({ doneReason: 'length', promptEvalCount: 3317, evalCount: 779 });
        expect(msg).toContain('3317');
        expect(msg).toContain('779');
        expect(msg).toContain('4096');
    });
    it('treats missing counts as zero rather than printing undefined', () => {
        const msg = truncationMessage({ doneReason: 'length' });
        expect(msg).toContain('0 prompt + 0 reply = 0');
        expect(msg).not.toContain('undefined');
    });
});
