import { groupsFor, projectGroups } from '../../lib/projectGroups';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, FileText, FileX, Folder, FolderOpen, Library } from 'lucide-react';

const IDLE = { status: 'idle', projects: [] };

const labelOf = (scope, openDocName) => {
    if (scope.kind === 'projects' && scope.projectFiles) return `Filtered projects (${scope.projectIds.length})`;
    if (scope.kind === 'projects') return `Selected projects (${scope.projectIds.length})`;
    if (scope.kind === 'library') return 'All library documents';
    if (scope.kind === 'project') return scope.project?.name ? `Project: ${scope.project.name}` : 'Project unavailable';
    if (scope.kind === 'document') return openDocName ? `This document: ${openDocName}` : 'This document';
    return 'No document';
};

const menuItems = (menu) => [...(menu?.querySelectorAll('[role^="menuitem"]') ?? [])];

const TITLES = {
    projects: 'Search only current documents in the selected projects.',
    library: 'Search indexed uploads, shares and current files across your projects.',
    none: "The assistant won't read a document in this chat.",
    document: 'The assistant can search and read this document.',
    project: "The assistant can search this project's documents.",
};

/**
 * What this chat is about (C2.1 spec §6): no document, the open document, or
 * a project. A menu button — Enter, Space or the arrow keys open it, the
 * arrows move, Escape closes it. Replaces the "Use this document" switch.
 * The scopes are radio items (one is checked); "Choose a project…" is a plain
 * item that opens the list.
 *
 * `scope` is {kind: 'none'|'document'|'project', project?: {id, name}}; a
 * project whose `name` is null is one the reader can no longer see. Names are
 * rendered as text. `onChange` gets the same shape. "Choose a project…" calls
 * `loadProjects()` (a promise of [{id, name}]) only when chosen, not on mount.
 */
export default function ScopeChip({
    theme, scope, allowLibrary = false, openDocName = null, openDocVersion = null, openDocProjects = [], onChange, loadProjects, loadProjectFiles,
}) {
    const [open, setOpen] = useState(false);
    const [choose, setChoose] = useState(IDLE);   // the "Choose a project…" list: idle | loading | ready | empty | error
    const rootRef = useRef(null);
    const buttonRef = useRef(null);
    const menuRef = useRef(null);
    const loadSeq = useRef(0);                   // a load that finishes after a newer one, or after close, is dropped
    const menuId = useId();

    const close = useCallback((refocus) => {
        loadSeq.current += 1;
        setChoose(IDLE);
        setOpen(false);
        if (refocus) buttonRef.current?.focus();
    }, []);

    // Opened: focus the current scope's item, else the first.
    useEffect(() => {
        if (!open) return;
        const all = menuItems(menuRef.current);
        (all.find((el) => el.getAttribute('aria-checked') === 'true') ?? all[0])?.focus();
    }, [open]);

    useEffect(() => {
        if (!open) return undefined;
        const onDown = (e) => { if (!rootRef.current?.contains(e.target)) close(false); };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open, close]);

    const pick = (next) => {
        close(true);
        onChange?.(next);
    };

    const chooseProject = (multiple = false) => {
        const seq = ++loadSeq.current;
        setChoose({ status: 'loading', projects: [] });
        new Promise((resolve) => resolve(loadProjects())).then(
            (list) => {
                if (loadSeq.current !== seq) return;
                const projects = Array.isArray(list) ? list : [];
                const selected = projects.filter(p => scope.projectIds?.includes(p.id)).map(p => p.id);
                setChoose({ status: projects.length ? 'ready' : 'empty', projects, multiple, selected, filters: Object.fromEntries(Object.entries(scope.projectFiles || {}).filter(([id]) => selected.includes(id))) });
            },
            () => { if (loadSeq.current === seq) setChoose({ status: 'error', projects: [] }); },
        );
    };

    const onKeyDown = (e) => {
        // In the reader, Space (play/pause) and Escape (stop) are narration
        // shortcuts on window. Keep them off the chip and its menu: Space opens
        // or picks (the button's own click still fires; nothing preventDefaults
        // it), Escape closes the menu.
        if (e.key === ' ' || e.key === 'Enter' || e.key === 'Escape') e.stopPropagation();
        if (!open) {
            if (e.target === buttonRef.current && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault();
                setOpen(true);
            }
            return;
        }
        if (e.key === 'Escape') {
            e.preventDefault();
            close(true);
        } else if (e.key === 'Tab') {
            close(false);   // focus moves on by itself
        } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
            e.preventDefault();
            const all = menuItems(menuRef.current);
            if (all.length === 0) return;
            const at = all.indexOf(document.activeElement);
            const next = e.key === 'Home' ? 0
                : e.key === 'End' ? all.length - 1
                : e.key === 'ArrowDown' ? (at + 1) % all.length
                : (at < 0 ? all.length - 1 : (at - 1 + all.length) % all.length);
            all[next].focus();
        }
    };

    const isProject = (id) => scope.kind === 'project' && scope.project?.id === id;
    const projectItem = (p) => (
        <Item key={p.id} radio theme={theme} current={isProject(p.id)} icon={<Folder size={12} />}
            onSelect={() => pick({ kind: 'project', project: { id: p.id, name: p.name } })}>
            {p.name}
        </Item>
    );
    const toggle = (ids) => {
        const current = ids.every(id => choose.selected.includes(id));
        const selected = current ? choose.selected.filter(id => !ids.includes(id)) : [...new Set([...choose.selected, ...ids])];
        const filters = { ...choose.filters };
        if (current) for (const id of ids) delete filters[id];
        setChoose({ ...choose, selected, filters });
    };

    const browse = async (project) => {
        const seq = ++loadSeq.current;
        setChoose(previous => ({ ...previous, browsing: project, files: null }));
        try {
            const rows = await loadProjectFiles(project.id);
            if (seq === loadSeq.current) setChoose(previous => ({
                ...previous, files: rows.filter(d => d.state !== 'attachment'),
            }));
        } catch {
            if (seq === loadSeq.current) setChoose(previous => ({ ...previous, files: false }));
        }
    };
    const filterFiles = (ids) => {
        const pid = choose.browsing.id;
        const held = choose.filters[pid] ?? (choose.selected.includes(pid) ? choose.files.map(d => d.id) : []);
        const next = ids.every(id => held.includes(id)) ? held.filter(id => !ids.includes(id)) : [...new Set([...held, ...ids])];
        const filters = { ...choose.filters, [pid]: next };
        if (!next.length) delete filters[pid];
        const selected = choose.selected.filter(id => id !== pid);
        if (next.length) selected.push(pid);
        setChoose({ ...choose, filters, selected });
    };
    const accent = ['projects', 'project', 'document', 'library'].includes(scope.kind) ? 'text-blue-500' : theme.textMuted;
    const Icon = scope.kind === 'library' ? Library : ['project', 'projects'].includes(scope.kind) ? Folder : scope.kind === 'document' ? FileText : FileX;
    const oldVersion = openDocVersion != null ? ` · v${openDocVersion} (old version)` : '';

    return (
        <div ref={rootRef} className="relative self-start max-w-full" onKeyDown={onKeyDown}>
            <button
                ref={buttonRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-controls={open ? menuId : undefined}
                title={TITLES[scope.kind]}
                onClick={() => (open ? close(false) : setOpen(true))}
                className={`max-w-full flex items-center gap-2 px-3 py-1.5 rounded-full border text-[11px] ${theme.border} ${theme.bgTertiary} ${theme.text} outline-none focus-visible:ring-2 focus-visible:ring-blue-500`}
            >
                <Icon size={12} className={`shrink-0 ${accent}`} />
                <span className="truncate max-w-[16rem]">{labelOf(scope, openDocName)}</span>
                {scope.kind === 'document' && oldVersion && <span className={`shrink-0 ${theme.textMuted}`}>{oldVersion}</span>}
                <ChevronDown size={12} className={`shrink-0 ${theme.textMuted}`} />
            </button>
            {open && (
                <div className={`absolute left-0 bottom-full mb-1 z-30 w-72 max-w-[calc(100vw-2rem)] max-h-72 overflow-y-auto rounded-xl border shadow-lg p-1 ${theme.border} ${theme.bgSecondary}`}>
                    <div ref={menuRef} id={menuId} role="menu" aria-label="What this chat is about" className="flex flex-col">
                        <Item radio theme={theme} current={scope.kind === 'none'} icon={<FileX size={12} />} onSelect={() => pick({ kind: 'none' })}>
                            No document
                        </Item>
                        {openDocName && (
                            <Item radio theme={theme} current={scope.kind === 'document'} icon={<FileText size={12} />} onSelect={() => pick({ kind: 'document' })}>
                                {`This document: ${openDocName}${oldVersion}`}
                            </Item>
                        )}
                        {allowLibrary && (
                            <Item radio theme={theme} current={scope.kind === 'library'} icon={<Library size={12} />}
                                onSelect={() => pick({ kind: 'library' })}>All library documents</Item>
                        )}
                        {openDocProjects.map(projectItem)}
                        {loadProjects && (
                            <Item theme={theme} icon={<FolderOpen size={12} />} onSelect={() => chooseProject()}>Choose a project…</Item>
                        )}
                        {choose.status === 'ready' && <div role="separator" className={`my-1 border-t ${theme.border}`} />}
                        {allowLibrary && loadProjects && (
                            <Item theme={theme} icon={<FolderOpen size={12} />} onSelect={() => chooseProject(true)}>
                                Select projects or groups…
                            </Item>
                        )}
                        {choose.status === 'ready' && (!choose.multiple ? choose.projects.map(projectItem) : <>
                            {projectGroups(choose.projects).map(group => {
                                const ids = choose.projects.filter(p => groupsFor(p).some(g => g.id === group.id)).map(p => p.id);
                                return <Item key={group.id} theme={theme} checkbox current={ids.every(id => choose.selected.includes(id))}
                                    onSelect={() => toggle(ids)}>Group: {group.name} ({ids.length})</Item>;
                            })}
                            <div role="separator" className={`my-1 border-t ${theme.border}`} />
                            {choose.projects.map(p => <div key={p.id}>
                                <Item theme={theme} checkbox current={choose.selected.includes(p.id)}
                                    onSelect={() => toggle([p.id])}>{p.name}{choose.filters[p.id] && ` · ${choose.filters[p.id].length} files`}</Item>
                                {loadProjectFiles && <Item theme={theme} icon={<FolderOpen size={12} />}
                                    onSelect={() => browse(p)}>Choose folders or files in {p.name}</Item>}
                                {choose.browsing?.id === p.id && <FileChoices theme={theme} files={choose.files}
                                    all={choose.selected.includes(p.id)} selected={choose.filters[p.id]} toggle={filterFiles} />}
                            </div>)}
                            {choose.selected.length > 0 && <Item theme={theme} onSelect={() => pick({
                                kind: 'projects', projectIds: choose.selected,
                                ...(Object.keys(choose.filters).length && { projectFiles: choose.filters }),
                            })}>Use selected projects ({choose.selected.length})</Item>}
                        </>)}
                    </div>
                    {choose.status === 'loading' && <Status theme={theme}>Loading projects…</Status>}
                    {choose.status === 'empty' && <Status theme={theme}>You're not in any project yet.</Status>}
                    {choose.status === 'error' && <Status theme={theme}>Couldn't load projects.</Status>}
                </div>
            )}
        </div>
    );
}

// `radio`: one of the scopes (aria-checked says which is current); else an action.
function Item({ theme, radio = false, checkbox = false, current = false, icon = null, onSelect, children }) {
    return (
        <button
            type="button"
            role={checkbox ? 'menuitemcheckbox' : radio ? 'menuitemradio' : 'menuitem'}
            tabIndex={-1}
            aria-checked={checkbox || radio ? current : undefined}
            onClick={onSelect}
            className={`w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] outline-none hover:bg-blue-500/10 focus:bg-blue-500/15 focus:ring-1 focus:ring-inset focus:ring-blue-500 ${theme.text} ${current ? 'font-bold' : ''}`}
        >
            {icon && <span aria-hidden="true" className={`shrink-0 ${theme.textMuted}`}>{icon}</span>}
            <span className="flex-1 min-w-0 wrap-anywhere">{children}</span>
            {current && <Check size={12} aria-hidden="true" className="shrink-0 text-blue-500" />}
        </button>
    );
}

function Status({ theme, children }) {
    return <p role="status" className={`px-2.5 py-1.5 text-[11px] italic ${theme.textMuted}`}>{children}</p>;
}

function FileChoices({ theme, files, selected, all, toggle }) {
    if (!files) return <Status theme={theme}>{files === false ? 'Files unavailable.' : 'Loading files…'}</Status>;
    if (!files.length) return <Status theme={theme}>No readable files.</Status>;
    const folders = new Map();
    for (const file of files) {
        const parts = file.name.split('/');
        for (let i = 1; i < parts.length; i++) {
            const path = parts.slice(0, i).join('/') + '/';
            if (!folders.has(path)) folders.set(path, []);
            folders.get(path).push(file.id);
        }
    }
    const checked = id => selected ? selected.includes(id) : all;
    return <div className={`ms-2 border-s wrap-anywhere ${theme.border}`}>
        {[...folders].map(([path, ids]) => <Item key={path} theme={theme} checkbox
            current={ids.every(checked)} onSelect={() => toggle(ids)}>{path}</Item>)}
        {files.map(file => <Item key={file.id} theme={theme} checkbox
            current={checked(file.id)} onSelect={() => toggle([file.id])}>{file.name}</Item>)}
    </div>;
}
