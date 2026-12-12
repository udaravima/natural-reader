import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, FileText, Folder, Library, Loader2 } from 'lucide-react';
import { apiFetch } from '../utils/apiFetch';
import FilterList from './FilterList';

const personal = { id: null, name: 'My uploads and shared files' };

export default function LibraryPicker({ theme, apiHost, apiPort, onOpen }) {
    const [folder, setFolder] = useState(null);
    const [opening, setOpening] = useState(null);
    const [attempt, setAttempt] = useState(0);
    const path = !folder ? '/v1/projects' : folder.id
        ? `/v1/projects/${encodeURIComponent(folder.id)}/documents` : '/v1/docs';

    async function open(doc) {
        setOpening(doc.doc_id);
        try {
            await onOpen({ ...doc, file_name: folder.id ? doc.name : doc.file_name });
        } finally {
            setOpening(null);
        }
    }

    return (
        <>
            {folder && (
                <button disabled={opening !== null} onClick={() => setFolder(null)}
                    className={`w-full text-left ${theme.hover} ${theme.text}`}>
                    <ChevronLeft size={16} className="shrink-0" aria-hidden="true" />
                    <span className="text-blue-600">Projects</span>
                    <span className="flex-1 wrap-anywhere">{folder.name}</span>
                </button>
            )}
            <PickerList key={JSON.stringify([apiHost, apiPort, path, attempt])}
                {...{ theme, apiHost, apiPort, path, folder, opening, open, setFolder }}
                retry={() => setAttempt(n => n + 1)} />
        </>
    );
}

function PickerList({ theme, apiHost, apiPort, path, folder, opening, open, setFolder, retry }) {
    const [items, setItems] = useState(null);
    useEffect(() => {
        const controller = new AbortController();
        const { signal } = controller;
        async function load() {
            try {
                const response = await apiFetch(apiHost, apiPort, path, { signal });
                if (!response.ok) throw new Error('Library unavailable');
                const rows = await response.json();
                if (signal.aborted) return;
                if (!folder) setItems(rows.filter(project => project.my_role));
                else setItems(folder.id ? rows : rows.filter(doc => doc.in_library));
            } catch {
                if (!signal.aborted) setItems(false);
            }
        }
        load();
        return () => controller.abort();
    }, [apiHost, apiPort, path, folder]);

    const row = `w-full text-left text-sm ${theme.hover} ${theme.text}`;
    const title = item => folder && !folder.id ? item.file_name : item.name;
    return (
        <div className="max-h-[min(40dvh,20rem)] overflow-y-auto overscroll-contain custom-scrollbar">
            {!folder && (
                <button className={row} onClick={() => setFolder(personal)}>
                    <Library size={16} className="shrink-0" aria-hidden="true" />
                    <span className="flex-1">{personal.name}</span>
                    <ChevronRight size={16} aria-hidden="true" />
                </button>
            )}
            {items === null ? (
                <div role="status">{folder ? 'Loading documents…' : 'Loading projects…'}</div>
            ) : items === false ? (
                <div role="alert">Couldn’t load {folder ? 'documents' : 'projects'}.
                    <button className="underline" onClick={retry}>Retry</button>
                </div>
            ) : !items.length ? (
                <div role="status" className={`p-3 ${theme.textMuted}`}>
                    {!folder ? 'No projects yet.' : folder.id ? 'No documents in this project.' : 'No saved documents yet.'}
                </div>
            ) : (
                <FilterList items={items} theme={theme} label={folder ? 'Find a document' : 'Find a project'} textOf={title}>
                    {matches => matches.map(item => (
                        <button key={item.id ?? item.doc_id} disabled={opening !== null} className={row}
                            onClick={() => folder ? open(item) : setFolder(item)}>
                            {!folder ? <Folder size={16} className="shrink-0 text-blue-500" aria-hidden="true" />
                                : opening === item.doc_id ? <Loader2 size={16} className="shrink-0 motion-safe:animate-spin" aria-hidden="true" />
                                    : <FileText size={16} className="shrink-0 text-blue-500" aria-hidden="true" />}
                            <span className="flex-1 wrap-anywhere">{title(item)}</span>
                            {!folder && <ChevronRight size={16} aria-hidden="true" />}
                            {folder?.id && <span className={theme.textMuted}>v{item.version}</span>}
                        </button>
                    ))}
                </FilterList>
            )}
        </div>
    );
}
