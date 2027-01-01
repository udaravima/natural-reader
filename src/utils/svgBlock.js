import { createCodeHider } from './codeHider';

// What may stand before the drawing in its file: an XML heading, a doctype, comments.
const STARTS = /^\s*(?:<\?xml[^>]*>\s*|<!doctype[^>]*>\s*|<!--[\s\S]*?-->\s*)*<svg[\s>]/i;
const TAG = /<svg[\s>]|<\/svg>/gi;
const MARKUP = new Set(['', 'xml', 'html', 'xhtml']);

// One <svg> from its first tag to the end of the text: two of them, or a page around one, is code to read.
function isOneDrawing(code) {
  if (!STARTS.test(code)) return false;
  let open = 0;
  for (const tag of code.matchAll(TAG)) {
    open += tag[0][1] === '/' ? -1 : 1;
    if (open === 0) return !code.slice(tag.index + tag[0].length).trim();
  }
  return false;
}

/** Whether a code block is shown as a drawing: marked svg, or marked as markup, as models often do, and nothing else. */
export function isSvgBlock(language, code) {
  if (language === 'svg') return /<svg[\s>]/i.test(code);
  return MARKUP.has(language) && isOneDrawing(code);
}

const plain = (text) => text.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

/** The author's own title or label, else only what it is. */
export function svgAlt(code) {
  const head = /<svg[^>]*>/i.exec(code)?.[0] ?? '';
  const title = plain(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(code)?.[1] ?? '') || /\saria-label=(["'])(.*?)\1/i.exec(head)?.[2].trim();
  return title ? `Drawing: ${title}` : 'Drawing';
}

/**
 * Puts a fence round each SVG a reply holds without one. Markdown cuts such a drawing at its empty lines and shows it as
 * text and pieces of code. One still being written is fenced to the end of what is there.
 */
export function fenceSvg(text) {
  if (!/<svg\s/i.test(text)) return text;
  const found = [];
  const hider = createCodeHider((block) => { if (block.svg && /^ {0,3}$/.test(block.indent)) found.push(block); });
  hider.feed(text);
  hider.flush();
  let out = '';
  let from = 0;
  for (const { start, end } of found) {
    const svg = text.slice(start, end);
    const marks = '`'.repeat(Math.max(3, ...[...svg.matchAll(/`+/g)].map((run) => run[0].length + 1)));
    out += `${text.slice(from, start)}${marks}svg\n${svg}\n${marks}${end < text.length && text[end] !== '\n' ? '\n' : ''}`;
    from = end;
  }
  return out + text.slice(from);
}
