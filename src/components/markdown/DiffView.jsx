import { classifyDiffLine } from './classifyDiffLine';

// One block row per line, tinted by kind. Plain text only: no markup is built
// from the diff content. Colours come from the --code-* variables CodeBlock sets.
// inline-block + min-width:100% makes the code box as wide as the widest row (or the
// viewport), so every row's tint stretches to it and survives horizontal scrolling.
const WRAP = { display: 'inline-block', minWidth: '100%' };

export default function DiffView({ code, codeRef }) {
  return (
    <code ref={codeRef} className="font-mono" style={WRAP}>
      {code.split('\n').map((line, i) => (
        <span key={i} className="code-diff-row" data-diff={classifyDiffLine(line)}>{line}</span>
      ))}
    </code>
  );
}
