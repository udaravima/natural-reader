// GitHub-style callouts: a top-level blockquote whose first line is only
// `[!NOTE]` (or TIP, IMPORTANT, WARNING, CAUTION, any case). One detector is
// shared by the remark plugin and, later, read-aloud, so they cannot disagree.

export const CALLOUT_TITLES = {
  note: 'Note',
  tip: 'Tip',
  important: 'Important',
  warning: 'Warning',
  caution: 'Caution',
};

const MARKER = /^\[!(note|tip|important|warning|caution)\][ \t]*(?:\n|$)/i;

// Returns { type, title, marker } or null. `marker` is how many characters of
// the first text node the marker and its line break take up.
function parseMarker(blockquote) {
  if (blockquote?.type !== 'blockquote') return null;
  const para = blockquote.children?.[0];
  if (para?.type !== 'paragraph') return null;
  const first = para.children?.[0];
  if (first?.type !== 'text') return null;
  const m = MARKER.exec(first.value);
  if (!m) return null;
  // Marker used the whole text node: it is alone on its line only if the
  // paragraph ends there or a hard break follows. Anything else (emphasis,
  // a link...) would be text on the same line.
  // A match that ended on a newline already ends the line, whatever follows.
  if (!m[0].endsWith('\n') && m[0].length === first.value.length) {
    const next = para.children[1];
    if (next && next.type !== 'break') return null;
  }
  const type = m[1].toLowerCase();
  return { type, title: CALLOUT_TITLES[type], marker: m[0].length };
}

export function detectCallout(blockquote) {
  const hit = parseMarker(blockquote);
  return hit ? { type: hit.type, title: hit.title } : null;
}

export function remarkCallouts() {
  return (tree) => {
    for (const node of tree.children || []) {
      const hit = parseMarker(node);
      if (!hit) continue;
      const para = node.children[0];
      const first = para.children[0];
      first.value = first.value.slice(hit.marker);
      if (!first.value) para.children.shift();
      // A marker followed by a hard break leaves the break behind.
      if (para.children[0]?.type === 'break') para.children.shift();
      if (!para.children.length) node.children.shift();
      node.data = node.data || {};
      node.data.hProperties = { ...node.data.hProperties, dataCallout: hit.type };
    }
  };
}
