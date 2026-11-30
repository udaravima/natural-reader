// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { segmentMarkdown, splitSentences, chunkLayout } from './segmentation';

const DIR = new URL('../../server/tests/fixtures/segmentation/', import.meta.url);
const text = new TextDecoder('utf-8').decode(readFileSync(new URL('callout.md', DIR)));
const expectedLayout = JSON.parse(readFileSync(new URL('callout.md.expected.json', DIR), 'utf-8'));

describe('callouts in segmentation', () => {
    const blocks = segmentMarkdown(text);
    const quotes = blocks.filter((b) => b.type === 'blockquote');

    it('keeps each block plain text and sentence count as before', () => {
        for (const b of blocks) {
            expect(b.plain.length).toBeGreaterThan(0);
            // the sentence count is what the plain text splits into, with the marker still in it
            expect(b.sentences.length).toBe(splitSentences(b.plain).length);
        }
        expect(quotes.map((b) => b.plain)).toEqual([
            '[!WARNING]\nBack up the database first. A failed migration cannot be undone.',
            '[!NOTE]\nStaging is rebuilt every Friday.',
            'A plain quote stays a plain quote. It has no title.',
        ]);
    });

    it('says the title in the first sentence of a callout', () => {
        expect(quotes[0].sentences[0]).toBe('Warning: Back up the database first.');
        expect(quotes[0].sentences[1]).toBe('A failed migration cannot be undone.');
        expect(quotes[1].sentences[0]).toBe('Note: Staging is rebuilt every Friday.');
    });

    it('leaves a plain quote alone', () => {
        expect(quotes[2].sentences[0]).toBe('A plain quote stays a plain quote.');
    });

    it('does not retitle a marker inside a nested quote', () => {
        const nested = segmentMarkdown('> outer\n>\n> > [!NOTE]\n> > inner text here.\n');
        expect(nested[0].sentences.join(' ')).not.toMatch(/^Note:/);
        expect(nested[0].sentences.join(' ')).toContain('[!NOTE]');
    });

    // The same three inputs, and the same rule, as the shared speech cases (server/tests/fixtures/speech/sentences_cases.json)
    // that pin markdownToSpeech and the phone twin: the title is said once.
    it.each([
        ['> [!WARNING]\n> Warning: x', 'Warning: x'],
        ['> [!NOTE]\n> **Note:** x', 'Note: x'],
        ['> [!CAUTION]\n> caution: x', 'caution: x'],
        ['> [!TIP]\n> Tips are good.', 'Tip: Tips are good.'],
        ['> [!WARNING]\n> Note: x', 'Warning: Note: x'],
    ])('says the title once: %j', (md, spoken) => {
        const [block] = segmentMarkdown(md);
        expect(block.sentences.join(' ')).toBe(spoken);
    });

    it('does not move chunks or pages', () => {
        expect(chunkLayout('markdown', text)).toEqual(expectedLayout);
    });
});
