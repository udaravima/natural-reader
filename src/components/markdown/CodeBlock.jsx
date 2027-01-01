import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { CodeBlockContext } from './CodeBlockContext';
import { copyText } from './copyText';
import { displayName, highlightToElements, loadHighlighter, useHighlighterReady } from './highlight';
import { paletteVars } from './codePalette';
import DiffView from './DiffView';
import MermaidDiagram from './MermaidDiagram';
import { isSvgBlock } from '../../utils/svgBlock';
import './code.css';

// Per-surface sizing, close to what each surface used before.
const SURFACE = {
  reader: { margin: 'my-3', text: 'text-sm' },
  pdf: { margin: 'my-3', text: 'text-sm' },
  chat: { margin: 'my-2', text: 'text-xs' },
};

// `asCode`: a drawing's own source, under the drawing.
export default function CodeBlock({ asCode = false, ...props }) {
  const { complete, onFixDiagram } = useContext(CodeBlockContext);
  if (asCode) return <HighlightedCode {...props} />;
  if (props.language === 'mermaid') {
    return <MermaidDiagram {...props} complete={complete} onFixDiagram={onFixDiagram} />;
  }
  if (isSvgBlock(props.language, props.code)) return <MermaidDiagram {...props} kind="svg" complete={complete} />;
  return <HighlightedCode {...props} />;
}

function HighlightedCode({ language, code, darkMode, surface, wrapperProps = {} }) {
  const [state, setState] = useState('idle');
  const timer = useRef(null);
  const codeRef = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  const s = SURFACE[surface] || SURFACE.reader;
  const isDiff = language === 'diff' || language === 'patch';
  const ready = useHighlighterReady();
  useEffect(() => { if (!isDiff) loadHighlighter(); }, [isDiff]);
  // Memoised per block: a streaming reply re-colours only the block that grew.
  const coloured = useMemo(
    () => (isDiff || !ready ? null : highlightToElements(code, language)),
    [isDiff, ready, code, language],
  );

  const onCopy = async () => {
    const result = await copyText(code, codeRef.current);
    setState(result);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 2000);
  };
  // Platform-neutral: Mac users copy with Command, not Ctrl. A polite status announces the result to screen readers.
  const copyStatus = state === 'copied' ? 'Copied' : state === 'manual' ? 'Selected. Copy it with your keyboard' : '';

  return (
    <div {...wrapperProps} className={`${s.margin} rounded-lg overflow-hidden code-block ${wrapperProps.className || ''}`} style={paletteVars(darkMode)}>
      <div className="flex items-center justify-between px-3 pt-1.5 text-xs opacity-80">
        {language ? <span data-code-label>{displayName(language)}</span> : <span />}
        <div className="flex items-center gap-2">
          <span role="status" aria-live="polite">{copyStatus}</span>
          <button
            type="button"
            onClick={onCopy}
            className="px-1.5 py-0.5 rounded hover:bg-slate-500/20"
          >
            Copy
          </button>
        </div>
      </div>
      <pre className={`p-3 overflow-x-auto font-mono ${s.text}`}>
        {isDiff ? (
          <DiffView code={code} codeRef={codeRef} />
        ) : (
          <code ref={codeRef} className="font-mono">{coloured ?? code}</code>
        )}
      </pre>
    </div>
  );
}
