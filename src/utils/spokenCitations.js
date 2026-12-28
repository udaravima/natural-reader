/**
 * Citations a voice leaves out. A reply names its sources in brackets, "(page 7)", "(Guide.md, page 3; Notes.txt,
 * pages 4-5)", "(example.com)": on the page they are links (src/lib/citations.js), read aloud they are noise. Only
 * whole brackets holding nothing but citations count, so "See page 7" and "(about two pages)" are still spoken.
 *
 * Twin of _drop_citations and _citation_around in server/phone/sentences.py: change both, with a shared case in
 * server/tests/fixtures/speech/sentences_cases.json.
 */

const MAX = 300;   // characters inside the brackets; it bounds every scan below

const PAGES = String.raw`(?:pages?[ \t]+|pp?\.[ \t]*)[0-9]{1,6}(?:[ \t]*(?:[-–—,&]|,?[ \t]*and\b)[ \t]*[0-9]{1,6})*`;
const PAGE_PART = new RegExp(`^(?:.{1,250},[ \\t]*)?${PAGES}$`, 'i');
const PAGES_SO_FAR = /^(?:p|pa|pag|pages?|pp?\.?|(?:pages?[ \t]|pp?\.)[-–—,&and0-9 \t]*)?$/i;
const SITE = /^(?:https?:\/\/)?(?:[a-z0-9-]{1,63}\.){1,5}([a-z]{2,24})(?:\/[^\s]*)?$/;
// Endings that look like a site's and are a file's ("README.md"): a file name in brackets is part of the sentence.
const FILE_ENDINGS = new Set(['md', 'pdf', 'txt', 'doc', 'docx', 'csv', 'json', 'html', 'htm', 'xml', 'xls', 'xlsx',
    'ppt', 'pptx', 'png', 'jpg', 'jpeg', 'gif', 'svg', 'zip', 'py', 'js', 'jsx', 'ts', 'tsx', 'yml', 'yaml', 'toml',
    'log', 'wav']);

const isSite = (text) => {
    const m = SITE.exec(text.trim());
    return Boolean(m) && !FILE_ENDINGS.has(m[1]);
};
const isPart = (part) => PAGE_PART.test(part.trim()) || part.split(',').every(isSite);
const isCitation = (inner) => inner.length <= MAX && !inner.includes('\n') && inner.split(';').every(isPart);

/** Where the bracket opened at `open` closes, or -1: brackets inside it count, and only MAX characters are read. */
const closeOf = (text, open) => {
    let depth = 0;
    for (let i = open; i < text.length && i <= open + MAX + 1; i += 1) {
        if (text[i] === '(') depth += 1;
        else if (text[i] === ')') {
            depth -= 1;
            if (depth === 0) return i;
        }
    }
    return -1;
};

/** `text` without its citations, or the space before each. One pass pairs the brackets, so it stays linear. */
export function dropCitations(text) {
    const opened = [];
    const pairs = [];
    for (const { 0: bracket, index } of text.matchAll(/[()]/g)) {
        if (bracket === '(') opened.push(index);
        else if (opened.length) pairs.push([opened.pop(), index]);
    }
    let out = '';
    let copied = 0;
    for (const [open, close] of pairs.sort((x, y) => x[0] - y[0])) {
        if (open >= copied && close - open <= MAX + 1 && isCitation(text.slice(open + 1, close))) {
            out += text.slice(copied, open).replace(/(?<![ \t])[ \t]+$/, '');
            copied = close + 1;
        }
    }
    return out + text.slice(copied);
}

/**
 * Whether a cut at `at` would fall inside a citation, for a reply still arriving: 0 when it wouldn't, where the
 * citation ends when it would, and -1 when the text so far can't tell yet (wait for more).
 */
export function citationAround(text, at) {
    let depth = 0;
    let open = at - 1;
    for (; open >= 0 && open >= at - MAX; open -= 1) {
        if (text[open] === ')') depth += 1;
        else if (text[open] === '(') {
            if (depth === 0) break;
            depth -= 1;
        }
    }
    if (text[open] !== '(' || open < at - MAX) return 0;
    const close = closeOf(text, open);
    if (close >= 0) return isCitation(text.slice(open + 1, close)) ? close + 1 : 0;
    const soFar = text.slice(open + 1);
    if (soFar.length > MAX || soFar.includes('\n')) return 0;
    const parts = soFar.split(/[;,]/);
    const last = parts.pop().trim();
    return PAGES_SO_FAR.test(last) || parts.some((p) => PAGE_PART.test(p.trim())) || (parts.length > 0 && parts.every(isSite))
        ? -1 : 0;
}
