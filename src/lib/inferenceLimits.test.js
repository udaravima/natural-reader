import { describe, it, expect } from 'vitest';
import { serverContextSize } from './inferenceLimits';

describe('the context size the server will use (admin console v2, Task 8)', () => {
    it('reads the server\'s snake_case context_size into camelCase', () => {
        expect(serverContextSize({ context_size: { fixed: 8192, auto: 16384 } }))
            .toEqual({ fixedNumCtx: 8192, autoNumCtx: 16384 });
        expect(serverContextSize({ context_size: { fixed: null, auto: 16384 } }))
            .toEqual({ fixedNumCtx: null, autoNumCtx: 16384 });
    });

    it('has none for a model the server does not size (cloud, openai) or a malformed value', () => {
        expect(serverContextSize({ id: 'x' })).toBeNull();
        expect(serverContextSize(undefined)).toBeNull();
        expect(serverContextSize({ context_size: null })).toBeNull();
        expect(serverContextSize({ context_size: { fixed: null, auto: 'big' } })).toBeNull();
    });
});
