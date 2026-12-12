import { useEffect, useState } from 'react';
import { FileText, Loader2 } from 'lucide-react';
import { apiFetch } from '../utils/apiFetch';
import FilterList from './FilterList';

export default function LibraryPicker({ theme, apiHost, apiPort, onOpen }) {
    const [docs, setDocs] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const [opening, setOpening] = useState(null);

    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            try {
                const response = await apiFetch(apiHost, apiPort, '/v1/docs', { signal });
                if (!response.ok) throw new Error('Library unavailable');
                const data = await response.json();
                if (!signal.aborted) setDocs(data);
            } catch {
                if (!signal.aborted) setDocs(false);
            }
        }
        load();
        return () => controller.abort();
    }, [apiHost, apiPort, attempt]);

    async function open(doc) {
        setOpening(doc.doc_id);
        try {
            await onOpen(doc);
        } finally {
            setOpening(null);
        }
    }

    if (docs === null) return <div role="status">Loading documents…</div>;
    if (docs === false) return (
        <div role="alert">
            Couldn’t load your library.
            <button className="underline" onClick={() => { setDocs(null); setAttempt(attempt + 1); }}>Retry</button>
        </div>
    );
    if (!docs.length) return <div role="status">No saved documents yet. Choose a file from your device to start reading.</div>;

    return (
        <div className="max-h-[min(40dvh,20rem)] overflow-y-auto overscroll-contain custom-scrollbar">
            <FilterList items={docs} theme={theme} label="Find a document" textOf={doc => doc.file_name}>
                {matches => matches.map(doc => (
                    <button key={doc.doc_id} disabled={opening !== null}
                        className={`w-full text-left text-sm ${theme.hover} ${theme.text}`}
                        onClick={() => open(doc)}>
                        {opening === doc.doc_id
                            ? <Loader2 size={16} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                            : <FileText size={16} className="shrink-0 text-blue-500" aria-hidden="true" />}
                        <span className="flex-1 wrap-anywhere">{doc.file_name}</span>
                    </button>
                ))}
            </FilterList>
        </div>
    );
}
