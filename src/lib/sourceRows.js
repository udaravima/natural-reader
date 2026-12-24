import { fromMarkdown } from 'mdast-util-from-markdown';
import { gfm } from 'micromark-extension-gfm';
import { gfmFromMarkdown } from 'mdast-util-gfm';
import { remarkCitations } from './citations.js';

// Use the same Markdown rules as inline links. A filename in code or a link
// written by the model cannot create a citation or add a page to the chips.
function linkedPages(content, cite) {
    const links = new Map();
    if (!cite || !/\b(?:pages?\s+|pp?\.\s*)\d/i.test(content)) return links;
    const tree = fromMarkdown(content, { extensions: [gfm()], mdastExtensions: [gfmFromMarkdown()] });
    remarkCitations(cite)(tree);
    function visit(node) {
        const props = node.data?.hProperties;
        if (node.type === 'link' && props?.['data-cite-page']) {
            const id = props['data-cite-doc'] || cite.single?.docId;
            const key = id + ':' + props['data-cite-page'];
            const quote = props['data-cite-quote'];
            // A page chip has no way to choose between different quotations.
            links.set(key, links.has(key) && links.get(key) !== quote ? null : quote);
        }
        node.children?.forEach(visit);
    }
    visit(tree);
    return links;
}

export function sourceRows(sources, calls, content, cite) {
    if (!sources) return [];
    const links = linkedPages(content, cite);
    const read = new Set();
    for (const call of Array.isArray(calls) ? calls : []) {
        const result = call?.result_summary;
        if (!result?.ok || !['read_document_pages', 'extract_from_documents'].includes(call.name)) continue;
        for (const doc of Array.isArray(result.documents) ? result.documents : [result]) {
            if (!Array.isArray(doc?.pages)) continue;
            const id = doc.document?.docId || doc.docId;
            for (const page of doc.pages) read.add(id + ':' + page);
        }
    }
    const rows = new Map(['Cited', 'Read', 'Matched', 'Searched'].map(label => [label, []]));
    for (const doc of sources.documents ?? [sources]) {
        if (!doc?.docId || !Array.isArray(doc.pages)) continue;
        const groups = new Map();
        for (const page of doc.pages) {
            const key = doc.docId + ':' + page;
            const label = links.has(key) ? 'Cited' : read.has(key) ? 'Read' : doc.used ? 'Matched' : 'Searched';
            if (!groups.has(label)) groups.set(label, []);
            groups.get(label).push({ page, quote: links.get(key) });
        }
        for (const [label, pages] of groups) rows.get(label).push({ ...doc, pages });
    }
    return [...rows].filter(([, docs]) => docs.length);
}
