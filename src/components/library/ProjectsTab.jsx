import { groupsFor } from '../../lib/projectGroups';
import DescriptionDraft from '../DescriptionDraft';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowDown, Folder, Search } from 'lucide-react';
import { roleLabel } from '../../lib/projectRoles';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function ProjectsTab({ theme, projects, onOpenProject, api, reload }) {
  const [query, setQuery] = useState('');
  const [groups, setGroups] = useState([]);
  const [edit, setEdit] = useState(null);
  const nameField = useRef(null);
  const editing = Boolean(edit);
  useEffect(() => {
    if (editing) nameField.current?.focus();
  }, [editing]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!api?.groups) return;
    let active = true;
    api.groups().then(rows => { if (active && Array.isArray(rows)) setGroups(rows.filter(row => row.id && row.name)); })
      .catch(() => { if (active) setError('Could not load your groups.'); });
    return () => { active = false; };
  }, [api]);

  async function change(action) {
    setBusy(true);
    setError('');
    try {
      await action();
      setEdit(null);
      await reload();
      setGroups(await api.groups());
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (projects === null) return <p role="status" className={theme.textMuted}>Loading…</p>;
  const needle = query.trim().toLowerCase();
  const matches = item => [item.name, item.description].some(text => text?.toLowerCase().includes(needle));
  const byGroup = new Map([...groups, { id: '', name: 'Ungrouped' }].map(g => [g.id, { ...g, items: [] }]));
  for (const project of projects) {
    const sections = groupsFor(project).map(g => byGroup.get(g.id)).filter(Boolean);
    for (const section of sections.length ? sections : [byGroup.get('')]) {
      if (!needle || matches(project) || matches(section)) section.items.push(project);
    }
  }
  const sections = [...byGroup.values()].filter(g => g.items.length || (g.id && (!needle || matches(g))));
  const field = `w-full rounded-lg border p-2 ${theme.bg} ${theme.border} ${theme.text}`;
  return (
    <>
      {api && <div className="flex items-center justify-between gap-3">
        <span className={theme.textSecondary}>Personal groups</span>
        <button className="min-h-11 font-medium underline" disabled={busy || !!edit}
          onClick={() => setEdit({ name: '', description: '' })}>New group</button>
      </div>}
      {error && <p role="alert">{error}</p>}
      {edit && <form className={`grid gap-3 rounded-xl border p-4 ${theme.border}`} onSubmit={e => {
        e.preventDefault();
        change(() => api.saveGroup(edit.id, { name: edit.name.trim(), description: edit.description }));
      }}>
        <label>Group name<input ref={nameField} required maxLength={100} className={field} value={edit.name} disabled={busy}
          onChange={e => setEdit({ ...edit, name: e.target.value })} /></label>
        <label>Description<textarea maxLength={500} rows={3} className={field} value={edit.description || ''} disabled={busy}
          onChange={e => setEdit({ ...edit, description: e.target.value })} /></label>
        {edit.id && <DescriptionDraft request={() => api.groupDraft(edit.id)} disabled={busy} setBusy={setBusy}
          onUse={description => setEdit({ ...edit, description })} />}
        <div className="flex flex-wrap items-center gap-4">
          <button className="min-h-11 rounded-lg bg-blue-700 px-4 text-white" disabled={busy || !edit.name.trim()}>Save group</button>
          <button type="button" disabled={busy} onClick={() => setEdit(null)}>Cancel</button>
          {edit.id && <button type="button" disabled={busy} className="ms-auto underline" onClick={() => {
            if (window.confirm('Delete this personal group? Its projects will return to Ungrouped.')) change(() => api.deleteGroup(edit.id));
          }}>Delete group</button>}
        </div>
      </form>}
      {!projects.length && <p className={theme.textSecondary}>No projects yet. Create one with New project.</p>}
      <label className={`library-search ${theme.border} ${theme.bgSecondary}`}>
        <Search size={17} aria-hidden="true" className={theme.textSecondary} />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          className="flex-1 min-w-0" placeholder="Find a project…" aria-label="Search projects" />
      </label>
      {needle && !sections.length && (
        <p role="status" className={theme.textSecondary}>No matching projects. <button className="underline" onClick={() => setQuery('')}>Clear search</button></p>
      )}
      {sections.map((g, index) => {
        const cards = <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {g.items.map(p => (
          <div key={p.id} className={`flex min-w-0 flex-col rounded-xl border ${theme.border} ${theme.bgSecondary}`}>
          <button onClick={() => onOpenProject(p.id)} aria-label={`Open project ${p.name}`}
            className={`project-entry flex-1 min-w-0 flex flex-col items-start gap-2 p-4 text-left rounded-xl border ${theme.border} ${theme.bgSecondary} hover:border-blue-500`}>
            <span className="flex items-center justify-between w-full gap-2">
              <Folder size={25} aria-hidden="true" className="text-blue-500 fill-blue-500/15" />
              {p.my_role && <span className="text-xs font-medium text-blue-600">{roleLabel(p.my_role)}</span>}
            </span>
            <span className="text-base font-semibold wrap-anywhere">{p.name}</span>
            {p.description && <span className={`text-sm line-clamp-3 wrap-anywhere ${theme.textSecondary}`}>{p.description}</span>}
            <span className={`mt-auto pt-2 text-xs ${theme.textMuted}`}>
              {plural(p.member_count, 'member')} · {plural(p.doc_count, 'document')}
            </span>
          </button>
          {groups.length > 0 && p.my_role && <details className="mx-3 mb-3 text-sm">
            <summary className="cursor-pointer py-2">Groups ({groupsFor(p).length})</summary>
            {groups.map(group => <label key={group.id} className="flex items-center gap-2 min-h-10 wrap-anywhere">
              <input type="checkbox" disabled={busy || !!edit} checked={groupsFor(p).some(item => item.id === group.id)}
                onChange={event => {
                  const action = event.target.checked ? 'add' : 'remove';
                  change(() => api.fileProject(p.id, group.id, action));
                }} />
              {group.name}
            </label>)}
          </details>}
          </div>
          ))}
        </div>;
        if (!groups.length) return <div key="all">{cards}</div>;
        return <details key={g.id + (needle ? ":search" : "")} open className={`border-t py-2 ${theme.border}`}>
          <summary className="cursor-pointer py-3 font-semibold wrap-anywhere">{g.name}
            <span className={`ms-3 text-xs font-normal ${theme.textSecondary}`}>{plural(g.items.length, 'project')} · {plural(g.items.reduce((n,p) => n + (p.doc_count ?? 0), 0), 'document')}</span>
          </summary>
          {g.description && <p className={`mb-2 text-sm wrap-anywhere ${theme.textSecondary}`}>{g.description}</p>}
          {g.id && <div className="mb-2 flex items-center gap-2">
            <button className="min-h-10 underline" disabled={busy || !!edit} aria-label={`Edit group ${g.name}`} onClick={() => setEdit({ id: g.id, name: g.name, description: g.description })}>Edit group</button>
            {!needle && [['up', ArrowUp], ['down', ArrowDown]].map(([direction, Icon]) =>
              <button key={direction} className="grid size-11 place-items-center disabled:opacity-40"
                aria-label={`Move ${g.name} ${direction}`} disabled={busy || !!edit || (direction === 'up' ? index === 0 : index === groups.length - 1)}
                onClick={() => change(() => api.moveGroup(g.id, direction))}><Icon size={16} /></button>)}
          </div>}
          {cards}
        </details>;
      })}
    </>
  );
}
