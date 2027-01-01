import { describe, it, expect } from 'vitest';
import { segmentMarkdown, paginateMarkdownBlocks } from './segmentation';

// What the reader speaks for a Markdown document. A whole table or code block used to be one "sentence" (1,288
// characters seen), longer than Kokoro can render inside the reader's 15 s request timeout, so reading stalled.
const spoken = (md) => segmentMarkdown(md).flatMap((b) => b.sentences);

const TABLE = [
    '| URL Pattern | Owner | Status |',
    '| --- | --- | --- |',
    '| /pricing | web | Live |',
    '| /account/* | backend | Planned. Needs review |',
].join('\n');

describe('spoken Markdown', () => {
    it('reads a table as its columns, then one row at a time', () => {
        expect(spoken(TABLE)).toEqual([
            'A table with 3 columns: URL Pattern, Owner, Status.',
            '/pricing, web, Live.',
            '/account/*, backend, Planned.',
            'Needs review.',
        ]);
        expect(spoken('| Name |\n| --- |\n| web |')[0]).toBe('A table with 1 column: Name.');
    });

    it('announces a code block instead of reading it', () => {
        expect(spoken('```ts\nconst a = 1;\nconst b = 2;\nexport { a, b };\n```')).toEqual(['A code block, 3 lines.']);
        expect(spoken('```\nnpm test\n```')).toEqual(['A code block, 1 line.']);
    });

    it('announces a diagram instead of reading its source', () => {
        expect(spoken('```mermaid\nflowchart TB\n  A --> B\n```')).toEqual(['A diagram.']);
        expect(spoken('```svg\n<svg width="9"><text>Hi</text></svg>\n```')).toEqual(['A drawing.']);
    });

    it('speaks list items apart, not glued into one word', () => {
        expect(spoken('- It holds no user accounts.\n- Account service runs apart')).toEqual([
            'It holds no user accounts.',
            'Account service runs apart',
        ]);
    });

    it('announces a code block inside a list item without reading the code', () => {
        expect(spoken('1. Install it:\n\n   ```bash\n   npm ci\n   npm test\n   ```\n2. Run it.')).toEqual([
            'Install it:',
            'A code block, 2 lines.',
            'Run it.',
        ]);
    });

    it('highlights the table while any of its rows is read', () => {
        const [page] = paginateMarkdownBlocks(segmentMarkdown(`Intro.\n\n${TABLE}`));
        expect(page.paragraphMap).toEqual([0, 1, 1, 1, 1]);
    });

    it('keeps page breaks where they were: rows and announcements do not move a page', () => {
        // The server reproduces this layout (server/services/extract.py) so citations land on the shown page, and
        // reading positions are saved per page: a table still weighs what its glued text did, a code block nothing.
        const prose = Array.from({ length: 38 }, (_, i) => `Sentence ${i}.`).join(' ');
        const rows = Array.from({ length: 50 }, (_, i) => `| r${i} | v${i} |`).join('\n');
        const md = `${prose}\n\n| A | B |\n| --- | --- |\n${rows}\n\n\`\`\`\ncode\n\`\`\`\n\nLast one.`;
        const pages = paginateMarkdownBlocks(segmentMarkdown(md), 40);
        expect(pages).toHaveLength(1);
        expect(pages[0].sentences).toHaveLength(38 + 51 + 1 + 1);
    });
});
