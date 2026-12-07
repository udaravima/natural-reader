// Pure text helpers for the read-aloud extension. No chrome.* or live globals —
// callers pass in the Document so this is unit-testable under jsdom.

export function splitSentences(text) {
    // A blank line is a block break (a heading, a list item, a table row, a paragraph): each block is split on its
    // own, so one with no full stop isn't run into the next. A single newline is only a wrap, and joins.
    // Within a block, split at whitespace that follows a sentence terminator. Keeps every
    // character, so a terminator not followed by a space (e.g. "$3.99",
    // "1.800.555.1234") stays inside its sentence. Simple by design —
    // abbreviations like "Dr." may still over-split (accepted v1 limitation).
    return (text || '')
        .split(/\n\s*\n/)
        .flatMap((block) => {
            const clean = block.replace(/\s+/g, ' ').trim();
            return clean ? clean.split(/(?<=[.!?])\s+/) : [];
        })
        .map((s) => s.trim())
        .filter(Boolean);
}

// The chunks the toolbar asks the server for, one request each. The first is rendered before anything is heard,
// so it is small; each next one renders while the one before it plays (the toolbar prefetches one ahead).
// Sizes are in characters, because render time follows characters: a page's title or breadcrumb is a "sentence"
// of a few characters, and counting sentences let a 22-character chunk be followed by a 587-character one (about
// 8 s of silence). Kokoro on CPU renders about 5x faster than speech plays, at any speed (measured 2026-11-29),
// so each chunk may hold up to twice the characters of the one before it; the margin covers one other reader
// taking turns at Kokoro. The first chunk fills to `first` characters (its last sentence may run over), so it is
// never a lone title. A sentence longer than the budget gets a chunk of its own: the only silence left.
export function chunkForReading(sentences, first = 100, max = 3000) {
    const out = [];
    let i = 0;
    let budget = null;                     // null: the first chunk, filled until it reaches `first`
    while (i < sentences.length) {
        const chunk = [];
        let size = 0;
        while (i < sentences.length) {
            const next = sentences[i].length;
            // The first chunk may run over `first` to avoid a lone title, but not past 4x it: a very long second
            // sentence waits for chunk 2 rather than delaying the first sound by a minute.
            const room = budget === null ? size < first && size + next <= 4 * first : size + next <= budget;
            if (chunk.length > 0 && !room) break;
            chunk.push(sentences[i]);
            size += next;
            i += 1;
        }
        out.push(chunk);
        budget = Math.min(max, 2 * size);
    }
    return out;
}

// The service worker runs this in the page with chrome.scripting, which sends
// only the function's source: it must not reference anything else in this
// module. doc is null there, so it reads the page's document.
export function extractSelectionOrPage(doc, mode) {
    const d = doc || document;
    if (mode === 'selection') {
        const sel = d.getSelection && d.getSelection();
        return ((sel && sel.toString()) || '').trim();
    }
    // innerText respects rendering in a real browser; jsdom leaves it undefined,
    // so fall back to textContent for tests.
    const textOf = (el) => ((el.innerText != null ? el.innerText : el.textContent) || '');
    // A plain-text file (Chrome shows it as one <pre>) is prose to read, not a code block to announce.
    if (d.contentType === 'text/plain') {
        return (d.body ? textOf(d.body) : '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    }
    const main = d.querySelector('article, main') || d.body;
    if (!main) return '';

    // The page as blocks joined by blank lines (splitSentences splits there), the way a listener needs it: a code
    // block or diagram is announced, not read; a data table is its columns, then one row at a time; list items and
    // headings stand alone. Everything is defined in here, because only this function's source reaches the page.
    const SKIP = new Set(['script', 'style', 'noscript', 'template', 'svg', 'iframe', 'canvas', 'video', 'audio',
        'object', 'select', 'textarea', 'input']);
    const BLOCK = new Set(['address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'details', 'dialog',
        'div', 'dl', 'dt', 'fieldset', 'figcaption', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
        'header', 'hr', 'legend', 'li', 'main', 'nav', 'ol', 'p', 'section', 'summary', 'table', 'tbody', 'td',
        'tfoot', 'th', 'thead', 'tr', 'ul']);
    // Content a wrapper can hold. aria-hidden hides an icon from a screen reader; on a wrapper holding content (the
    // page behind an open cookie dialog) it hides nothing a listener should miss.
    const CONTENT = 'p, h1, h2, h3, h4, h5, h6, li, table, pre, article, main, section';
    const view = d.defaultView;
    const styleOf = (el) => (view && view.getComputedStyle ? view.getComputedStyle(el) : null);
    const isHidden = (el, cs) => el.hidden
        || (el.getAttribute('aria-hidden') === 'true' && !el.querySelector(CONTENT))
        || (!!cs && (cs.display === 'none' || cs.visibility === 'hidden'));
    // A <pre> is code when a highlighter marked it (a <code> inside, or a highlight/language/code class on it or its
    // parent, as Pygments, Sphinx, Prism, highlight.js and Pandoc do). A bare <pre> is prose: a man page, an RFC.
    // ("lang-" only on the <pre> itself, as prettify writes it: on a wrapper it usually names a human language.)
    const isCodePre = (el) => !!el.querySelector('code')
        || /highlight|language-|lang-|code|hljs|prettyprint/i.test(el.className)
        || /highlight|language-|code|hljs|prettyprint/i.test(el.parentElement ? el.parentElement.className : '');
    const blocks = [];
    let line = '';
    const flush = () => {
        const t = line.replace(/\s+/g, ' ').trim();
        if (t) blocks.push(t);
        line = '';
    };
    const say = (s) => { flush(); blocks.push(s); };
    const cellText = (el) => textOf(el).replace(/\s+/g, ' ').trim();
    const endSentence = (s) => (/[.!?]$/.test(s) ? s : `${s}.`);
    const isDiagram = (el) => el.classList.contains('mermaid') || el.classList.contains('language-mermaid')
        || (el.localName === 'svg' && el.hasAttribute('aria-roledescription'))
        || (el.localName === 'pre' && !!el.querySelector('code.language-mermaid, code.lang-mermaid'));
    const speakTable = (el) => {
        const shown = (x) => !isHidden(x, styleOf(x));
        const rows = Array.from(el.rows).filter(shown);
        const cellsOf = (r) => Array.from(r.cells).filter(shown);
        // A header row: in <thead>, or header cells only, beside at most an empty corner cell.
        const isHead = (r) => r.parentElement.localName === 'thead' || (cellsOf(r).some((c) => c.localName === 'th')
            && cellsOf(r).every((c) => c.localName === 'th' || !cellText(c)));
        const head = rows.length > 0 && isHead(rows[0]) ? rows[0] : null;
        const cols = Math.max(0, ...rows.map((r) => cellsOf(r).reduce((n, c) => n + (c.colSpan || 1), 0)));
        const names = head ? cellsOf(head).map(cellText).filter(Boolean) : [];
        if (el.caption) say(endSentence(cellText(el.caption)));
        say(`A table with ${cols} ${cols === 1 ? 'column' : 'columns'}${names.length ? `: ${names.join(', ')}` : ''}.`);
        for (const r of rows) {
            if (r === head) continue;
            const row = cellsOf(r).map(cellText).filter(Boolean).join(', ');
            if (row) say(endSentence(row));
        }
    };
    const walk = (node) => {
        if (node.nodeType === 3) { line += node.data; return; }
        if (node.nodeType !== 1) return;
        const el = node;
        const tag = el.localName;
        if (SKIP.has(tag)) {
            if (tag === 'svg' && isDiagram(el) && !isHidden(el, styleOf(el))) say('A diagram.');
            return;
        }
        const cs = styleOf(el);
        if (isHidden(el, cs)) return;
        if (isDiagram(el)) { say('A diagram.'); return; }
        if (tag === 'br') { line += ' '; return; }
        // A toolbar button ("Copy") is skipped; one that is a heading or opens a section (an FAQ, an accordion) is read.
        if (tag === 'button' && !el.closest('h1, h2, h3, h4, h5, h6') && !el.hasAttribute('aria-expanded')) return;
        if (tag === 'details' && !el.open) {
            const summary = Array.from(el.children).find((c) => c.localName === 'summary');
            flush();
            if (summary) walk(summary);
            flush();
            return;
        }
        if (tag === 'pre') {
            if (isCodePre(el)) {
                const code = (el.textContent || '').replace(/\n+$/, '');
                const n = code ? code.split('\n').length : 0;
                say(n === 0 ? 'A code block.' : `A code block, ${n} ${n === 1 ? 'line' : 'lines'}.`);
            } else {
                // Prose: its blank lines are paragraph breaks, its single newlines only wraps.
                for (const p of textOf(el).split(/\n\s*\n/)) {
                    const t = p.replace(/\s+/g, ' ').trim();
                    if (t) say(t);
                }
            }
            return;
        }
        // A data table has header cells; a table used only for layout is read as ordinary blocks.
        if (tag === 'table' && Array.from(el.rows).some((r) => Array.from(r.cells).some((c) => c.localName === 'th'))) {
            speakTable(el);
            return;
        }
        const isBlock = BLOCK.has(tag) || (cs && /^(block|flex|grid|list-item|table)/.test(cs.display));
        if (isBlock) flush();
        for (const child of el.childNodes) walk(child);
        if (isBlock) flush();
    };
    walk(main);
    flush();
    return blocks.join('\n\n');
}
