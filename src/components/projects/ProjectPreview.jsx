import PythonPlayground from '../../playground/PythonPlayground';
import { useEffect, useState } from 'react';
import { highlightToElements, loadHighlighter, useHighlighterReady } from '../markdown/highlight';

export default function ProjectPreview({ api, doc, projectId, documents }) {
  const [content, setContent] = useState(null);
  const ready = useHighlighterReady();
  const image = doc.state === 'attachment';
  const ext = doc.name.split('.').at(-1).toLowerCase();
  useEffect(() => {
    let active = true;
    let url;
    if (!image) loadHighlighter();
    api.readFile(doc.doc_id).then(async blob => {
      if (!active) return;
      const value = image ? (url = URL.createObjectURL(blob)) : await blob.text();
      if (active) setContent({ value });
    }).catch(() => { if (active) setContent({ error: true }); });
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [api, doc.doc_id, image]);
  if (!content) return <p role="status">Loading preview…</p>;
  if (content.error) return <p role="alert">File unavailable.</p>;
  if (image) return <img className="max-h-96 object-contain" src={content.value} alt={doc.name} />;
  return <><pre className="max-h-96 overflow-auto rounded-lg p-3 bg-black/5 text-xs">
    <code className="hljs">{(ready && highlightToElements(content.value, ext === 'h' ? 'c' : ext)) || content.value}</code>
  </pre>
    {ext === 'py' && <PythonPlayground source={content.value} entry={doc} {...{ api, projectId, documents }} />}
  </>;
}
