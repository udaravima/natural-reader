import { describe, it, expect, afterEach } from 'vitest';
import { newAttachmentId } from './attachment';

// crypto.randomUUID exists only in secure contexts (HTTPS, localhost), like crypto.subtle.
describe('newAttachmentId', () => {
    const saved = Object.getOwnPropertyDescriptor(globalThis, 'crypto');
    afterEach(() => Object.defineProperty(globalThis, 'crypto', saved));

    it('still makes a unique id on plain HTTP, where crypto.randomUUID is missing', () => {
        Object.defineProperty(globalThis, 'crypto', { value: {}, configurable: true });
        const a = newAttachmentId();
        const b = newAttachmentId();
        expect(a).toMatch(/^att-/);
        expect(a).not.toBe(b);
    });
});
