import { describe, it, expect } from 'vitest';
import { splitSentences, chunkForReading, extractSelectionOrPage } from './text.js';

// What "Read whole page aloud" speaks: the page as extracted, split the way background.js splits it.
const spokenPage = (html) => {
    document.body.innerHTML = html;
    return splitSentences(extractSelectionOrPage(document, 'page'));
};

describe('splitSentences at block breaks', () => {
    it('splits at a blank line, so a heading or list item without a full stop stands alone', () => {
        expect(splitSentences('Setup\n\nRun it.')).toEqual(['Setup', 'Run it.']);
    });
    it('still joins a single newline, so hard-wrapped prose stays one sentence', () => {
        expect(splitSentences('one line\nwrapped here.')).toEqual(['one line wrapped here.']);
    });
});

describe('chunkForReading', () => {
    // Chunk 1 renders before the first sound; each next chunk renders while the one before it plays. Render time
    // follows characters, not sentences (a page's title or breadcrumb is a "sentence" of a few characters), and
    // Kokoro renders about 5x faster than speech plays at any speed (measured 2026-11-29: 5.2x at 1x, 5.1x at 2x).
    // So a chunk may hold at most twice the previous chunk's characters, which leaves room for one other reader.
    const chars = (c) => c.join('').length;
    const s28 = Array.from({ length: 200 }, (_, i) => `Sentence number ${String(i).padStart(3, '0')} is here.`);

    it('starts at about 100 characters and doubles the characters each time, up to 3,000', () => {
        const chunks = chunkForReading(s28);
        expect(chunks.map((c) => c.length)).toEqual([4, 8, 16, 32, 64, 76]);
        expect(chunks.map(chars)).toEqual([112, 224, 448, 896, 1792, 2128]);
        expect(chunks.flat()).toEqual(s28);
    });
    it('never sends a chunk with more than twice the characters of the one playing, unless one sentence is longer', () => {
        const s = ['Home', 'By Ann', `${'x'.repeat(300)}.`, ...Array.from({ length: 10 }, () => `${'y'.repeat(149)}.`)];
        const chunks = chunkForReading(s);
        expect(chars(chunks[0])).toBe(311);        // a lone title would be a 4-character chunk, then a long silence
        chunks.slice(1).forEach((c, i) => {
            expect(chars(c) <= 2 * chars(chunks[i]) || c.length === 1).toBe(true);
        });
        expect(chunks.flat()).toEqual(s);
    });
    it('keeps the first chunk short even when a very long sentence comes second', () => {
        const s = ['Short.', 'w'.repeat(5000)];
        expect(chunkForReading(s)[0]).toEqual(['Short.']);   // not 5,006 characters (about 64 s) before any sound
    });
    it('gives a sentence longer than the budget a chunk of its own', () => {
        const s = ['Short one.', 'z'.repeat(5000), 'Short two.'];
        expect(chunkForReading(s).flat()).toEqual(s);
    });
    it('ends for any budget, even none', () => {
        expect(chunkForReading(['a', 'b'], 0).flat()).toEqual(['a', 'b']);
        expect(chunkForReading(['', '', 'c'], 0).flat()).toEqual(['', '', 'c']);
    });
    it('returns [] for empty input', () => {
        expect(chunkForReading([])).toEqual([]);
    });
});

describe('reading a whole page', () => {
    it('announces a code block instead of reading it', () => {
        expect(spokenPage('<main><p>Intro.</p><pre><code>a = 1\nb = 2\nc = 3</code></pre><p>After.</p></main>'))
            .toEqual(['Intro.', 'A code block, 3 lines.', 'After.']);
    });
    it('announces a diagram, as Mermaid source or as a drawn Mermaid figure', () => {
        expect(spokenPage('<main><pre><code class="language-mermaid">flowchart TB\nA-->B</code></pre></main>'))
            .toEqual(['A diagram.']);
        expect(spokenPage('<main><div class="mermaid"><svg><text>A</text></svg></div></main>')).toEqual(['A diagram.']);
    });
    it('reads a data table as its columns, then one row at a time', () => {
        expect(spokenPage('<main><table><thead><tr><th>Name</th><th>Owner</th></tr></thead><tbody>'
            + '<tr><td>/pricing</td><td>web</td></tr><tr><td>/account</td><td>backend</td></tr></tbody></table></main>'))
            .toEqual(['A table with 2 columns: Name, Owner.', '/pricing, web.', '/account, backend.']);
    });
    it('reads a layout table (no header cells) as ordinary text, cell by cell', () => {
        expect(spokenPage('<main><table><tr><td>Left text.</td><td>Right text</td></tr></table></main>'))
            .toEqual(['Left text.', 'Right text']);
    });
    it('speaks list items and headings apart', () => {
        expect(spokenPage('<main><h2>Setup</h2><ul><li>First item</li><li>Second <em>item</em></li></ul></main>'))
            .toEqual(['Setup', 'First item', 'Second item']);
    });
    it('skips what a reader never sees or hears', () => {
        expect(spokenPage('<main><p>Shown.</p><p hidden>Hidden.</p><span aria-hidden="true">Icon</span>'
            + '<script>x()</script><style>.a{}</style><svg><text>logo</text></svg><button>Copy</button>'
            + '<div class="mermaid" hidden><svg></svg></div></main>')).toEqual(['Shown.']);
    });
    it('reads prose kept in a plain <pre> (a man page, an RFC) instead of announcing it as code', () => {
        expect(spokenPage('<main><pre>NAME\n       ls - list directory contents\n\nDESCRIPTION\n'
            + '       List information about the FILEs.</pre></main>'))
            .toEqual(['NAME ls - list directory contents', 'DESCRIPTION List information about the FILEs.']);
    });
    it('announces a <pre> a highlighter marked as code, with or without a <code> inside', () => {
        expect(spokenPage('<main><div class="highlight"><pre>x = 1\ny = 2</pre></div></main>'))
            .toEqual(['A code block, 2 lines.']);
        expect(spokenPage('<main><pre class="prettyprint lang-js">x = 1</pre></main>')).toEqual(['A code block, 1 line.']);
    });
    it('reads prose in a <pre> whose wrapper only names a human language', () => {
        expect(spokenPage('<main><div class="lang-en"><pre>Plain words here.</pre></div></main>'))
            .toEqual(['Plain words here.']);
    });
    it('reads a button that is a heading (an FAQ or accordion), not a toolbar button', () => {
        expect(spokenPage('<main><h3><button aria-expanded="false">What does it cost</button></h3>'
            + '<div hidden>Answer.</div><p>Next.</p></main>')).toEqual(['What does it cost', 'Next.']);
    });
    it('skips a hidden table row', () => {
        expect(spokenPage('<main><table><tr><th>Plan</th><th>Price</th></tr><tr><td>Basic</td><td>$5</td></tr>'
            + '<tr style="display:none"><td>Hidden</td><td>$9</td></tr><tr hidden><td>Gone</td><td>$1</td></tr>'
            + '</table></main>')).toEqual(['A table with 2 columns: Plan, Price.', 'Basic, $5.']);
    });
    it('reads a page behind an open dialog, whose wrapper is aria-hidden', () => {
        expect(spokenPage('<div aria-hidden="true"><h1>Title</h1><p>Body text.</p></div>'
            + '<div role="dialog"><p>We use cookies.</p></div>')).toEqual(['Title', 'Body text.', 'We use cookies.']);
    });
    it('reads only the summary of a closed <details>', () => {
        expect(spokenPage('<main><details><summary>More</summary><p>Inside.</p></details></main>')).toEqual(['More']);
        expect(spokenPage('<main><details open><summary>More</summary><p>Inside.</p></details></main>'))
            .toEqual(['More', 'Inside.']);
    });
    it('joins a line break inside a paragraph, as before', () => {
        expect(spokenPage('<main><p>A line<br>broken here.</p></main>')).toEqual(['A line broken here.']);
    });
    it('finds the column names beside an empty corner cell, and counts spanned columns', () => {
        expect(spokenPage('<main><table><tr><td></td><th>Q1</th><th>Q2</th></tr>'
            + '<tr><th>Sales</th><td>5</td><td>7</td></tr></table></main>'))
            .toEqual(['A table with 3 columns: Q1, Q2.', 'Sales, 5, 7.']);
        expect(spokenPage('<main><table><tr><th colspan="2">Name</th><th>Owner</th></tr>'
            + '<tr><td>a</td><td>b</td><td>c</td></tr></table></main>'))
            .toEqual(['A table with 3 columns: Name, Owner.', 'a, b, c.']);
    });
    it('reads a plain-text file as prose, not as one code block', () => {
        const doc = { contentType: 'text/plain', querySelector: () => null,
            body: { innerText: 'line one\nwrapped.\n\nPara two.' } };
        expect(splitSentences(extractSelectionOrPage(doc, 'page'))).toEqual(['line one wrapped.', 'Para two.']);
    });
    it('still runs from its source alone with code and tables on the page', () => {
        document.body.innerHTML = '<main><pre><code>x</code></pre><table><tr><th>A</th></tr><tr><td>1</td></tr></table></main>';
        const injected = new Function(`return (${extractSelectionOrPage.toString()})`)();
        expect(splitSentences(injected(null, 'page'))).toEqual(['A code block, 1 line.', 'A table with 1 column: A.', '1.']);
    });
});

describe('splitSentences', () => {
    it('returns [] for empty/whitespace', () => {
        expect(splitSentences('')).toEqual([]);
        expect(splitSentences('   \n  ')).toEqual([]);
    });
    it('splits on . ! ? and trims', () => {
        expect(splitSentences('One. Two! Three?')).toEqual(['One.', 'Two!', 'Three?']);
    });
    it('keeps a final sentence with no terminal punctuation', () => {
        expect(splitSentences('No terminal punctuation here')).toEqual(['No terminal punctuation here']);
    });
    it('collapses whitespace/newlines', () => {
        expect(splitSentences('Hi.\n\n   There.')).toEqual(['Hi.', 'There.']);
    });
    it('does not drop text around decimals/numbers/phone numbers (regression)', () => {
        expect(splitSentences('The price is $3.99 today.')).toEqual(['The price is $3.99 today.']);
        expect(splitSentences('Call 1.800.555.1234 now.')).toEqual(['Call 1.800.555.1234 now.']);
    });
});

describe('extractSelectionOrPage', () => {
    it('returns the trimmed selection string in selection mode', () => {
        const doc = { getSelection: () => ({ toString: () => '  picked text  ' }) };
        expect(extractSelectionOrPage(doc, 'selection')).toBe('picked text');
    });
    it('reads article/main text in page mode', () => {
        document.body.innerHTML = '<nav>Menu</nav><main>Hello world. This is the body.</main>';
        expect(extractSelectionOrPage(document, 'page')).toBe('Hello world. This is the body.');
    });
    it('falls back to body when there is no article/main', () => {
        document.body.innerHTML = 'Just body text.';
        expect(extractSelectionOrPage(document, 'page')).toBe('Just body text.');
    });
    it('runs from its source alone, as chrome.scripting injects it', () => {
        document.body.innerHTML = '<main>Injected read.</main>';
        const injected = new Function(`return (${extractSelectionOrPage.toString()})`)();
        expect(injected(null, 'page')).toBe('Injected read.');
    });
});
