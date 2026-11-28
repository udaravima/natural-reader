import { useContext, useEffect, useRef, useState } from 'react';
import { CodeBlockContext } from './CodeBlockContext';
import { copyText } from './copyText';

const LABELS = {
  js: 'JavaScript', javascript: 'JavaScript', jsx: 'JSX', ts: 'TypeScript', typescript: 'TypeScript', tsx: 'TSX',
  py: 'Python', python: 'Python', sh: 'Shell', bash: 'Bash', zsh: 'Zsh', shell: 'Shell', json: 'JSON',
  yaml: 'YAML', yml: 'YAML', html: 'HTML', css: 'CSS', sql: 'SQL', md: 'Markdown', markdown: 'Markdown',
  diff: 'Diff', mermaid: 'Mermaid', cpp: 'C++', csharp: 'C#', cs: 'C#', go: 'Go', rs: 'Rust', rust: 'Rust',
};
const labelFor = (lang) => LABELS[lang] || lang.charAt(0).toUpperCase() + lang.slice(1);

// Per-surface sizing, close to what each surface used before.
const SURFACE = {
  reader: { margin: 'my-3', text: 'text-sm' },
  pdf: { margin: 'my-3', text: 'text-sm' },
  chat: { margin: 'my-2', text: 'text-xs' },
};

export default function CodeBlock({ language, code, darkMode, surface, wrapperProps = {} }) {
  // Read now, used by the diagram view in a later task.
  useContext(CodeBlockContext);
  const [state, setState] = useState('idle');
  const timer = useRef(null);
  const codeRef = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const s = SURFACE[surface] || SURFACE.reader;

  const onCopy = async () => {
    const result = await copyText(code, codeRef.current);
    setState(result);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2000);
  };
  const copyLabel = state === 'copied' ? 'Copied' : state === 'manual' ? 'Press Ctrl+C' : 'Copy';
  const bg = darkMode ? 'bg-slate-800/80 text-slate-100' : 'bg-slate-900/90 text-slate-100';

  return (
    <div {...wrapperProps} className={`${s.margin} rounded-lg overflow-hidden ${bg}`}>
      <div className="flex items-center justify-between px-3 pt-1.5 text-xs text-slate-300">
        {language ? <span data-code-label>{labelFor(language)}</span> : <span />}
        <button
          type="button"
          onClick={onCopy}
          aria-label="Copy code"
          className="px-1.5 py-0.5 rounded hover:bg-white/10"
        >
          {copyLabel}
        </button>
      </div>
      <pre className={`p-3 overflow-x-auto font-mono ${s.text}`}>
        <code ref={codeRef} className="font-mono">{code}</code>
      </pre>
    </div>
  );
}
