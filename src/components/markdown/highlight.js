import { useSyncExternalStore } from 'react';
import { Fragment, jsx, jsxs } from 'react/jsx-runtime';
import { toJsxRuntime } from 'hast-util-to-jsx-runtime';

// The grammar chunk loads once, on first need. Until it arrives (or if it
// fails) code is shown as plain text, so highlighting never blocks reading.
let lowlight = null;
let loading = null;
const listeners = new Set();
const emit = () => listeners.forEach((l) => l());

export function loadHighlighter() {
  if (!loading) {
    loading = import('./lowlightSetup.js')
      .then((m) => { lowlight = m.lowlight; emit(); })
      .catch(() => { /* stay plain */ });
  }
  return loading;
}

export function useHighlighterReady() {
  return useSyncExternalStore(
    (cb) => { listeners.add(cb); return () => listeners.delete(cb); },
    () => lowlight !== null,
    () => false,
  );
}

export const MAX_HIGHLIGHT_CHARS = 100_000;

export function highlightToElements(code, language) {
  if (!lowlight || !language || code.length > MAX_HIGHLIGHT_CHARS) return null;
  const lang = language.toLowerCase();
  if (!lowlight.registered(lang)) return null;
  try {
    return toJsxRuntime(lowlight.highlight(lang, code), { Fragment, jsx, jsxs });
  } catch {
    return null;
  }
}

const NAMES = {
  js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX',
  py: 'Python', python: 'Python', sh: 'Shell', bash: 'Bash', zsh: 'Zsh', shell: 'Shell', console: 'Console',
  json: 'JSON', yaml: 'YAML', yml: 'YAML', html: 'HTML', xml: 'XML', css: 'CSS', sql: 'SQL',
  md: 'Markdown', markdown: 'Markdown', diff: 'Diff', patch: 'Diff', mermaid: 'Mermaid', ini: 'INI',
  toml: 'TOML', dockerfile: 'Dockerfile', nginx: 'Nginx', c: 'C', cpp: 'C++', csharp: 'C#', cs: 'C#',
  go: 'Go', rs: 'Rust', rust: 'Rust', java: 'Java', text: 'Text', txt: 'Text', plaintext: 'Text',
};

export function displayName(language) {
  const key = (language || '').toLowerCase();
  return NAMES[key] || (language ? language.charAt(0).toUpperCase() + language.slice(1) : '');
}
