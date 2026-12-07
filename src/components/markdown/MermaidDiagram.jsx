import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import CodeBlock from './CodeBlock';
import { diagramAlt } from './diagramAlt';
import { getLabelMode, renderDiagram, subscribeLabelMode, whenLabelModeKnown } from '../../utils/mermaidRenderer';

const MARGIN = { reader: 'my-3', pdf: 'my-3', chat: 'my-2' };
const BUTTON = 'px-1.5 py-0.5 rounded hover:bg-slate-500/20';

// The drawn picture is an <img> from a blob: URL made from the frame's SVG text, verbatim. That text is never
// parsed or put into the page, and this app never opens the blob URL as a document, so "full size" is an in-page
// overlay showing the same <img>. (A person can still open the address by hand; the frame makes its SVG inert
// for that reason, see makeInert in src/mermaid-frame/frame.js.)
function FullSizeOverlay({ url, alt, width, height, darkMode, onClose }) {
  const closeRef = useRef(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
      else if (e.key === 'Tab') { e.preventDefault(); closeRef.current?.focus(); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Diagram, full size"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4"
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      {/* Close sits in a fixed header row; only the box below it scrolls, so panning a wide diagram sideways
          (a phone) never carries Close out of reach. */}
      <div className={`relative flex flex-col max-w-full max-h-full rounded-lg p-4 ${darkMode ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-900'}`}>
        <div className="flex shrink-0 justify-end pb-2">
          <button ref={closeRef} type="button" onClick={onClose} className={BUTTON}>
            Close
          </button>
        </div>
        <div className="min-h-0 overflow-auto">
          <img src={url} alt={alt} width={width} height={height} style={{ maxWidth: 'none' }} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

// The nearest ancestor that scrolls (overflow auto/scroll/overlay on either axis), or null for the viewport. Chat and
// the reader scroll inside such boxes, which clip a margin measured from the viewport.
function scrollParent(el) {
  for (let up = el?.parentElement; up; up = up.parentElement) {
    const { overflowX, overflowY } = getComputedStyle(up);
    if (/(auto|scroll|overlay)/.test(`${overflowX} ${overflowY}`)) return up;
  }
  return null;
}

export default function MermaidDiagram({
  code, darkMode, complete = true, onFixDiagram = null, surface = 'reader', wrapperProps = {},
}) {
  const { className: extraClass = '', ...restWrapper } = wrapperProps;
  const rootRef = useRef(null);
  const openerRef = useRef(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const [labelMode, setLabelModeState] = useState(() => getLabelMode());
  const [result, setResult] = useState(null); // { svg, width, height }
  const [picture, setPicture] = useState(null); // { result, url }: the URL made for that result
  const [error, setError] = useState(null); // { message, kind }
  const [attempt, setAttempt] = useState(0); // Try again bumps it
  const retryRef = useRef(false); // set by the Try again click, cleared by the draw it starts
  const [showSource, setShowSource] = useState(false);
  const [full, setFull] = useState(false);
  const theme = darkMode ? 'dark' : 'default';

  useEffect(() => subscribeLabelMode(setLabelModeState), []);

  // Draw only once the block is near the viewport, so a long history doesn't draw everything at once.
  useEffect(() => {
    if (near || typeof IntersectionObserver === 'undefined' || !rootRef.current) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) { setNear(true); observer.disconnect(); }
    }, { root: scrollParent(rootRef.current), rootMargin: '600px' });
    observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [near]);

  // One drawing per (text, theme, label mode). A newer effect run makes an older, slower result stale.
  useEffect(() => {
    if (!complete || !near) return undefined;
    let stale = false;
    (async () => {
      try {
        const htmlLabels = labelMode ?? await whenLabelModeKnown();
        if (stale) return;
        // Only the draw a Try again click started retries; a later theme or label-mode change must not.
        const retry = retryRef.current;
        retryRef.current = false;
        const drawn = await renderDiagram({ text: code, theme, htmlLabels, ...(retry && { retry: true }) });
        if (stale) return;
        setError(null);
        setResult(drawn);
      } catch (err) {
        if (stale) return;
        setResult(null);
        // 'diagram': Mermaid (or the frame's safety check) rejected this source. 'frame' and 'timeout': the renderer
        // failed, which a model can't fix. A failure that names no kind is taken as the diagram's.
        setError({ message: err?.message || 'The diagram could not be drawn.', kind: err?.kind || 'diagram' });
      }
    })();
    return () => { stale = true; };
  }, [code, theme, labelMode, complete, near, attempt]);

  // Each mounted image owns its object URL and revokes it when the picture changes or the block unmounts.
  useEffect(() => {
    if (!result) return undefined;
    const made = URL.createObjectURL(new Blob([result.svg], { type: 'image/svg+xml' }));
    // The effect owns an external resource (the object URL), so it has to publish it after creating it.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setPicture({ result, url: made });
    return () => URL.revokeObjectURL(made);
  }, [result]);

  const closeFull = () => {
    setFull(false);
    openerRef.current?.focus();
  };

  const source = (
    <CodeBlock language="plaintext" code={code} darkMode={darkMode} surface={surface} />
  );
  const box = `${MARGIN[surface] || MARGIN.reader} rounded-md ${extraClass}`;
  const note = darkMode ? 'text-slate-300' : 'text-slate-600';

  let body;
  if (!complete) {
    body = (
      <>
        <p className={`text-xs px-1 mb-1 ${note}`}>Diagram draws when the reply finishes</p>
        {source}
      </>
    );
  } else if (error) {
    body = (
      <>
        <p role="alert" className="text-sm px-1 mb-1 text-red-500">{error.message}</p>
        {source}
        {error.kind === 'diagram' ? (
          onFixDiagram && (
            <button
              type="button"
              onClick={() => onFixDiagram({ source: code, error: error.message })}
              className={`mt-1 text-xs ${BUTTON}`}
            >
              Fix diagram
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={() => { retryRef.current = true; setError(null); setAttempt((n) => n + 1); }}
            className={`mt-1 text-xs ${BUTTON}`}
          >
            Try again
          </button>
        )}
      </>
    );
  } else if (result && picture?.result === result) {
    const { url } = picture;
    const alt = diagramAlt(code);
    body = (
      <figure className="m-0">
        <img
          src={url}
          alt={alt}
          width={result.width}
          height={result.height}
          style={{ maxWidth: '100%', height: 'auto' }}
        />
        <div className="flex gap-2 text-xs opacity-80 mt-1">
          <button type="button" className={BUTTON} aria-expanded={showSource} onClick={() => setShowSource((v) => !v)}>
            {showSource ? 'Hide source' : 'Show source'}
          </button>
          <button ref={openerRef} type="button" className={BUTTON} onClick={() => setFull(true)}>
            Open full size
          </button>
        </div>
        {showSource && source}
        {full && (
          <FullSizeOverlay
            url={url}
            alt={alt}
            width={result.width}
            height={result.height}
            darkMode={darkMode}
            onClose={closeFull}
          />
        )}
      </figure>
    );
  } else {
    body = (
      <div className={`flex items-center justify-center text-sm ${note}`} style={{ minHeight: 120 }}>
        Drawing diagram…
      </div>
    );
  }

  return (
    <div {...restWrapper} ref={rootRef} className={box}>
      {body}
    </div>
  );
}
