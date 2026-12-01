// Alt text for a drawn diagram: the author's accTitle / accDescr when present, else "Diagram (<first keyword>)".
const ACC_TITLE = /^\s*accTitle\s*:\s*(.+)$/m;
const ACC_DESCR_LINE = /^\s*accDescr\s*:\s*(.+)$/m;
const ACC_DESCR_BLOCK = /^\s*accDescr\s*\{([^}]*)\}/m;

function firstKeyword(text) {
  let inFrontMatter = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line === '---') { inFrontMatter = !inFrontMatter; continue; }
    if (inFrontMatter || line.startsWith('%%')) continue;
    return line.split(/\s+/)[0];
  }
  return '';
}

export function diagramAlt(code) {
  const text = String(code ?? '').replace(/\r\n?/g, '\n');
  const title = ACC_TITLE.exec(text)?.[1].trim();
  const descr = (ACC_DESCR_BLOCK.exec(text)?.[1] ?? ACC_DESCR_LINE.exec(text)?.[1] ?? '')
    .split('\n').map((l) => l.trim()).filter(Boolean).join(' ');
  if (title && descr) return `${title}. ${descr}`;
  if (title || descr) return title || descr;
  const keyword = firstKeyword(text);
  return keyword ? `Diagram (${keyword})` : 'Diagram';
}
