import ChoiceButton from '../ChoiceButton';
import { groupsFor } from '../../lib/projectGroups';
import DescriptionDraft from '../DescriptionDraft';
import { useEffect, useRef, useState } from 'react';
import { ArrowUp, ArrowDown, Folder, Search } from 'lucide-react';
import { roleLabel } from '../../lib/projectRoles';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function ProjectsTab({ theme, projects, onOpenProject, api, reload }) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [filing, setFiling] = useState(null);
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
  const index = groups.findIndex(g => g.id === filter);
  const group = groups[index];
  const matchingGroups = new Set(groups.filter(matches).map(g => g.id));
  const visible = projects.filter(project => {
    const assigned = groupsFor(project);
    if (filter === 'none' && assigned.length) return false;
    if (group && !assigned.some(g => g.id === group.id)) return false;
    return !needle || matches(project) || assigned.some(g => matchingGroups.has(g.id));
  });
  const field = `w-full rounded-lg border p-2 ${theme.bg} ${theme.border} ${theme.text}`;
  return (
    <>
      {api && <div className="flex items-center justify-between gap-3">
        <select aria-label="Filter by group" className={`min-w-0 flex-1 rounded-lg border p-2 ${theme.bg} ${theme.border}`}
          value={group?.id ?? (filter === 'none' ? 'none' : 'all')} onChange={e => setFilter(e.target.value)}>
          <option value="all">All projects ({projects.length})</option>
          <option value="none">Ungrouped</option>
          {groups.map(g => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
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
            if (window.confirm('Delete this personal group? Projects and their other groups will be kept.')) change(() => api.deleteGroup(edit.id));
          }}>Delete group</button>}
        </div>
      </form>}
      {!projects.length && <p className={theme.textSecondary}>No projects yet. Create one with New project.</p>}
      <label className={`library-search ${theme.border} ${theme.bgSecondary}`}>
        <Search size={17} aria-hidden="true" className={theme.textSecondary} />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          className="flex-1 min-w-0" placeholder="Find a project…" aria-label="Search projects" />
      </label>
      {group?.description && <p className={`text-sm wrap-anywhere ${theme.textSecondary}`}>{group.description}</p>}
      {group && <div className="mb-2 flex items-center gap-2">
        <button className="min-h-10 underline" disabled={busy || !!edit} aria-label={`Edit group ${group.name}`} onClick={() => setEdit({ id: group.id, name: group.name, description: group.description })}>Edit group</button>
        {[['up', ArrowUp], ['down', ArrowDown]].map(([direction, Icon]) =>
          <button key={direction} className="grid size-11 place-items-center disabled:opacity-40"
            aria-label={`Move ${group.name} ${direction}`} disabled={busy || !!edit || (direction === 'up' ? index === 0 : index === groups.length - 1)}
            onClick={() => change(() => api.moveGroup(group.id, direction))}><Icon size={16} /></button>)}
      </div>}
      {!visible.length && (needle
        ? <p role="status">No matching projects. <button className="underline" onClick={() => setQuery('')}>Clear search</button></p>
        : projects.length > 0 && <p>No projects here. <button className="underline" onClick={() => setFilter('all')}>Show all projects</button></p>)}
      <div className="grid gap-2 grid-cols-[repeat(auto-fill,minmax(min(100%,16rem),1fr))]">
        {visible.map(p => (
          <div key={p.id} className={`flex min-w-0 flex-col rounded-lg border hover:border-blue-500 ${theme.border} ${theme.bgSecondary}`}>
            <button onClick={() => onOpenProject(p.id)} aria-label={`Open project ${p.name}`}
              className="project-entry flex-1 flex flex-col gap-1 px-3 pt-3 pb-2 text-left">
              <span className="flex items-center gap-2 w-full">
                <Folder size={17} aria-hidden="true" className="shrink-0 text-blue-500 fill-blue-500/15" />
                <span className="truncate font-semibold" title={p.name}>{p.name}</span>
                {p.my_role && <span className={`ms-auto text-xs ${theme.textSecondary}`}>{roleLabel(p.my_role)}</span>}
              </span>
              {p.description && <span className={`line-clamp-1 text-sm wrap-anywhere ${theme.textSecondary}`}>{p.description}</span>}
              <span className={`mt-auto text-xs ${theme.textMuted}`}>
                {plural(p.member_count, 'member')} · {plural(p.doc_count, 'document')}
              </span>
            </button>
            {groups.length > 0 && p.my_role && <button disabled={busy || !!edit}
              aria-label={`Groups for ${p.name}`} onClick={() => setFiling(p)}
              className={`flex items-center gap-2 border-t px-3 text-xs ${theme.border}`}>
              <span className="truncate">{groupsFor(p)[0]?.name || 'Ungrouped'}</span>
              {groupsFor(p).length > 1 && <span>+{groupsFor(p).length - 1}</span>}
              <span className="ms-auto underline">Groups</span>
            </button>}
          </div>
        ))}
      </div>
      {filing && <GroupPicker project={filing} groups={groups} theme={theme} busy={busy}
        close={() => setFiling(null)} save={changes => change(async () => {
          setFiling(null);
          try {
            for (const { id, action } of changes) await api.fileProject(filing.id, id, action);
          } catch (e) {
            await reload();
            throw new Error(`Some groups may have changed. Check the project and try again. ${e.message}`, { cause: e });
          }
        })} />}
    </>
  );
}

function GroupPicker({ project, groups, theme, busy, close, save }) {
  const dialog = useRef(null);
  const [search, setSearch] = useState('');
  const [changed, setChanged] = useState([]);
  useEffect(() => {
    const node = dialog.current;
    node.showModal();
    return () => node.close();
  }, []);
  const held = new Set(groupsFor(project).map(g => g.id));
  const visible = groups.filter(g => g.name.toLowerCase().includes(search.trim().toLowerCase()));
  const changes = changed.map(id => ({ id, action: held.has(id) ? 'remove' : 'add' }));
  return (
    <dialog ref={dialog} onCancel={close} aria-label={`Groups for ${project.name}`}
      className={`m-auto w-[min(28rem,92vw)] rounded-xl p-4 backdrop:bg-black/50 ${theme.bg} ${theme.text}`}>
      <h3 className="font-semibold wrap-anywhere">Groups for {project.name}</h3>
      <input type="search" aria-label="Find groups" placeholder="Find groups…" value={search}
        onChange={e => setSearch(e.target.value)} className={`my-3 w-full border rounded-lg p-2 ${theme.bg} ${theme.border}`} />
      <div className="flex flex-wrap gap-2 max-h-[35dvh] overflow-y-auto p-1">
        {!visible.length && <p>No matching groups.</p>}
        {visible.map(g => <ChoiceButton key={g.id} selected={held.has(g.id) !== changed.includes(g.id)}
          onClick={() => setChanged(changed.includes(g.id) ? changed.filter(id => id !== g.id) : [...changed, g.id])}>
          {g.name}
        </ChoiceButton>)}
      </div>
      <div role="status" className="my-3 text-sm max-h-[15dvh] overflow-y-auto wrap-anywhere">
        {!changes.length && 'Select groups to add or remove.'}
        {changes.map(({ id, action }) => <p key={id}>
          {action === 'add' ? 'Add to' : 'Remove from'} {groups.find(g => g.id === id)?.name}
        </p>)}
      </div>
      <div className="flex justify-end gap-4">
        <button onClick={close}>Cancel</button>
        <button disabled={busy || !changed.length} onClick={() => save(changes)}
          className="rounded-lg px-4 py-2 bg-blue-700 text-white disabled:opacity-50">Confirm groups</button>
      </div>
    </dialog>
  );
}
