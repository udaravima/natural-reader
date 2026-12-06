import { toString } from 'hast-util-to-string';

const LANG_CLASS = /^language-(\S+)/;

// Reads the language and text of a fenced block from react-markdown's `pre`
// node (the hast element), not from rendered children. The language is the
// first word of the info string, lowercased; the rest (`title="x"`) lives in
// data.meta and never reaches the class.
export function codeInfo(preNode) {
  const code = preNode?.children?.find((c) => c.type === 'element' && c.tagName === 'code');
  if (!code) return { language: '', code: '' };
  const classes = [].concat(code.properties?.className ?? []);
  let language = '';
  for (const c of classes) {
    const m = LANG_CLASS.exec(String(c));
    if (m) { language = m[1].toLowerCase(); break; }
  }
  let text = toString(code).replace(/\r\n?/g, '\n');
  if (text.endsWith('\n')) text = text.slice(0, -1);
  return { language, code: text };
}
