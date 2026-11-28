import { classifyDiffLine } from './classifyDiffLine';

// One block row per line, tinted by kind. Plain text only: no markup is built
// from the diff content. Colours come from the --code-* variables CodeBlock sets.
export default function DiffView({ code, codeRef }) {
  return (
    <code ref={codeRef} className="font-mono">
      {code.split('\n').map((line, i) => (
        <span key={i} className="code-diff-row" data-diff={classifyDiffLine(line)}>{line}</span>
      ))}
    </code>
  );
}
