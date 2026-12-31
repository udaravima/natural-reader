import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Folder } from 'lucide-react';
import ChoiceButton from '../ChoiceButton';
import { groupsFor, projectGroups } from '../../lib/projectGroups';
import { hits } from '../../lib/listSearch';
import { useLatest } from '../../hooks/useLatest';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Which projects a chat is about, in a window of its own: a search box on top, the list in between, and the button
 * that applies the choice always in view below it. A press outside does nothing, so ticks are never lost by accident;
 * Cancel and Escape leave the chat as it was.
 *
 * `multiple`: tick any number of projects or whole groups, and narrow a project to some of its files. Without it
 * (someone who may chat but not search documents), pressing a project picks it. `onPick` gets a scope: one whole
 * project is { kind: 'project', project }, which the server keeps with the chat; anything else is
 * { kind: 'projects', projectIds, projectNames, projectFiles? }.
 */
export default function ProjectPicker({ theme, scope, multiple = false, loadProjects, loadProjectFiles, onPick, onClose }) {
    const dialog = useRef(null);
    const search = useRef(null);
    const [attempt, setAttempt] = useState(0);
    const [projects, setProjects] = useState(null);   // null: loading, false: failed
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState([]);
    const [filters, setFilters] = useState({});       // { [projectId]: [file ids] }: only for a narrowed project
    const [openFiles, setOpenFiles] = useState(null); // the project whose files are shown
    const [files, setFiles] = useState({});           // { [projectId]: rows | null (loading) | false (failed) }

    // A layout effect, so close() runs while the window is still on the page: that is what gives the focus back to
    // the chip that opened it.
    useLayoutEffect(() => {
        const node = dialog.current;
        node.showModal?.();
        // With a mouse, type straight away. On a phone the keyboard would cover the list, and the browser has just put
        // the focus on the search box by itself: the window takes it.
        (window.matchMedia?.('(pointer: fine)').matches ? search.current : node).focus();
        return () => node.close?.();
    }, []);

    // What the chat uses now starts ticked, and at the top, where it can be seen. (Read once: the scope can't change
    // behind an open window.)
    const startRef = useRef(scope);
    const loadRef = useLatest(loadProjects);
    useEffect(() => {
        let current = true;
        new Promise((resolve) => { resolve(loadRef.current()); }).then((list) => {
            if (!current) return;
            const start = startRef.current;
            const rows = Array.isArray(list) ? list : [];
            const inUse = start.projectIds ?? (start.kind === 'project' ? [start.project?.id] : []);
            const ids = rows.filter((p) => inUse.includes(p.id)).map((p) => p.id);
            setSelected(ids);
            setFilters(Object.fromEntries(Object.entries(start.projectFiles ?? {}).filter(([id]) => ids.includes(id))));
            setProjects([...rows.filter((p) => ids.includes(p.id)), ...rows.filter((p) => !ids.includes(p.id))]);
        }, () => { if (current) setProjects(false); });
        return () => { current = false; };
    }, [loadRef, attempt]);

    const groups = useMemo(() => (multiple && projects ? projectGroups(projects).map((group) => ({
        ...group, ids: projects.filter((p) => groupsFor(p).some((g) => g.id === group.id)).map((p) => p.id),
    })) : []), [projects, multiple]);
    const shownGroups = groups.filter((g) => hits(query, g.name));
    const shown = (projects || []).filter((p) => hits(query, p.name, ...groupsFor(p).map((g) => g.name)));

    const toggle = (ids) => {
        const remove = ids.every((id) => selected.includes(id));
        setSelected(remove ? selected.filter((id) => !ids.includes(id)) : [...new Set([...selected, ...ids])]);
        if (remove) setFilters(Object.fromEntries(Object.entries(filters).filter(([id]) => !ids.includes(id))));
    };

    const showFiles = async (id) => {
        if (openFiles === id) { setOpenFiles(null); return; }
        setOpenFiles(id);
        if (files[id]) return;
        setFiles((all) => ({ ...all, [id]: null }));
        let rows;
        try {
            rows = (await loadProjectFiles(id)).filter((d) => d.state !== 'attachment');
        } catch {
            rows = false;
        }
        setFiles((all) => ({ ...all, [id]: rows }));
    };

    // All of a project's files is the whole project (files added later count too); none of them leaves it out.
    const toggleFiles = (id, ids) => {
        const every = files[id].map((d) => d.id);
        // Without files deleted since they were chosen: nobody can untick those.
        const had = filters[id]?.filter((f) => every.includes(f)) ?? (selected.includes(id) ? every : []);
        const next = ids.every((f) => had.includes(f)) ? had.filter((f) => !ids.includes(f)) : [...new Set([...had, ...ids])];
        const { [id]: _, ...rest } = filters;
        setFilters(next.length && !every.every((f) => next.includes(f)) ? { ...rest, [id]: next } : rest);
        setSelected(next.length ? [...new Set([...selected, id])] : selected.filter((p) => p !== id));
    };

    const pickOne = (p) => onPick({ kind: 'project', project: { id: p.id, name: p.name } });
    const use = () => {
        const chosen = selected.map((id) => projects.find((p) => p.id === id));
        const narrowed = Object.keys(filters).length > 0;
        if (chosen.length === 1 && !narrowed) pickOne(chosen[0]);
        else onPick({
            kind: 'projects', projectIds: selected, projectNames: chosen.map((p) => p.name),
            ...(narrowed && { projectFiles: filters }),
        });
    };

    const row = `flex min-h-11 w-full min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm ${theme.hover}`;
    return (
        <dialog ref={dialog} tabIndex={-1} data-own-keys aria-label="Projects for this chat"
            onCancel={(e) => { e.preventDefault(); onClose(); }}
            className={`m-auto w-[min(34rem,94vw)] rounded-2xl border p-0 backdrop:bg-black/50 ${theme.border} ${theme.bg} ${theme.text}`}>
            <div className="flex max-h-[min(85dvh,42rem)] flex-col">
                <div className="flex flex-col gap-3 p-4 pb-2">
                    <h2 className="font-semibold">Projects for this chat</h2>
                    <input ref={search} type="search" value={query} onChange={(e) => setQuery(e.target.value)}
                        aria-label="Find a project or group" placeholder="Find a project or group…"
                        className={`w-full rounded-lg border px-3 py-2 text-base md:text-sm ${theme.border} ${theme.bgSecondary} ${theme.text}`} />
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-2" tabIndex={-1}>
                    {projects === null && <p role="status" className={`py-3 text-sm ${theme.textMuted}`}>Loading projects…</p>}
                    {projects === false && <p role="alert" className="py-3 text-sm">Couldn&apos;t load projects.{' '}
                        <button type="button" className="underline" onClick={() => { setProjects(null); setAttempt((n) => n + 1); }}>Retry</button></p>}
                    {projects?.length === 0 && <p role="status" className={`py-3 text-sm ${theme.textMuted}`}>You&apos;re not in any project yet.</p>}
                    {projects?.length > 0 && !shown.length && !shownGroups.length &&
                        <p role="status" className={`py-3 text-sm ${theme.textMuted}`}>Nothing matches.</p>}
                    {shownGroups.length > 0 && (
                        <div role="group" aria-label="Groups" className="mb-2 flex flex-wrap gap-2 py-1">
                            {shownGroups.map((g) => {
                                const held = g.ids.filter((id) => selected.includes(id)).length;
                                return (
                                    <ChoiceButton key={g.id} selected={held === g.ids.length} onClick={() => toggle(g.ids)}>
                                        {g.name} ({held && held < g.ids.length ? `${held} of ${g.ids.length}` : g.ids.length})
                                    </ChoiceButton>
                                );
                            })}
                        </div>
                    )}
                    {shown.length > 0 && <ul aria-label="Projects">
                        {shown.map((p) => (
                            <li key={p.id}>
                                {!multiple ? (
                                    <button type="button" className={row} onClick={() => pickOne(p)}>
                                        <Folder size={16} aria-hidden="true" className="shrink-0 text-blue-500" />
                                        <span className="min-w-0 wrap-anywhere">{p.name}</span>
                                    </button>
                                ) : (
                                    <div className="flex items-center gap-1">
                                        <label className={row}>
                                            <input type="checkbox" className="size-4 shrink-0 accent-blue-700" checked={selected.includes(p.id)}
                                                aria-label={p.name} onChange={() => toggle([p.id])} />
                                            <span className="min-w-0 wrap-anywhere">{p.name}</span>
                                            {filters[p.id] && <span className={`shrink-0 text-xs ${theme.textSecondary}`}>{plural(filters[p.id].length, 'file')}</span>}
                                        </label>
                                        {loadProjectFiles && (
                                            <button type="button" aria-expanded={openFiles === p.id} aria-label={`Files in ${p.name}`}
                                                onClick={() => showFiles(p.id)}
                                                className={`flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-xs ${theme.hover} ${theme.textSecondary}`}>
                                                Files {openFiles === p.id ? <ChevronDown size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                                            </button>
                                        )}
                                    </div>
                                )}
                                {openFiles === p.id && <FileChoices theme={theme} row={row} files={files[p.id]} project={p.name}
                                    held={(id) => filters[p.id]?.includes(id) ?? selected.includes(p.id)}
                                    toggle={(ids) => toggleFiles(p.id, ids)} />}
                            </li>
                        ))}
                    </ul>}
                </div>
                <div className={`flex items-center gap-x-3 border-t p-3 px-4 ${theme.border} ${theme.bgSecondary}`}>
                    {multiple && <span role="status" className="sr-only">
                        {selected.length ? `${plural(selected.length, 'project')} selected` : 'Nothing selected'}
                    </span>}
                    {selected.length > 0 && multiple && <button type="button" className="min-h-11 text-sm underline"
                        onClick={() => { setSelected([]); setFilters({}); }}>Clear</button>}
                    <button type="button" className="ms-auto min-h-11 px-2 text-sm" onClick={onClose}>Cancel</button>
                    {multiple && <button type="button" disabled={!selected.length} onClick={use}
                        className="min-h-11 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white disabled:opacity-50">
                        {selected.length ? `Use ${plural(selected.length, 'project')}` : 'Use projects'}
                    </button>}
                </div>
            </div>
        </dialog>
    );
}

function FileChoices({ theme, row, files, project, held, toggle }) {
    if (!files) {
        return <p role="status" className={`ms-8 py-2 text-xs ${theme.textMuted}`}>{files === false ? 'Files unavailable.' : 'Loading files…'}</p>;
    }
    if (!files.length) return <p role="status" className={`ms-8 py-2 text-xs ${theme.textMuted}`}>No readable files.</p>;
    const folders = new Map();
    for (const file of files) {
        const parts = file.name.split('/');
        for (let i = 1; i < parts.length; i++) {
            const path = parts.slice(0, i).join('/') + '/';
            if (!folders.has(path)) folders.set(path, []);
            folders.get(path).push(file.id);
        }
    }
    const choice = (name, ids) => (
        <label key={name} className={row}>
            <input type="checkbox" className="size-4 shrink-0 accent-blue-700" aria-label={name} checked={ids.every(held)}
                onChange={() => toggle(ids)} />
            <span className="min-w-0 wrap-anywhere">{name}</span>
        </label>
    );
    return (
        <div role="group" aria-label={`Folders and files in ${project}`} className={`ms-4 border-s ps-2 ${theme.border}`}>
            {[...folders].map(([path, ids]) => choice(path, ids))}
            {files.map((file) => choice(file.name, [file.id]))}
        </div>
    );
}
