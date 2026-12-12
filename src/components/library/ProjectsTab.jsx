import { useState } from 'react';
import { Folder, Search } from 'lucide-react';
import { roleLabel } from '../../lib/projectRoles';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export default function ProjectsTab({ theme, projects, onOpenProject }) {
  const [query, setQuery] = useState('');
  if (projects === null) return <p role="status" className={theme.textMuted}>Loading…</p>;
  if (!projects.length) {
    return (
      <div className={`library-empty ${theme.textSecondary}`}>
        <Folder size={34} aria-hidden="true" className="text-blue-500" />
        <p className={`font-semibold ${theme.text}`}>No projects yet. Create one with New project.</p>
        <p>Use a project to group related documents and invite people to read them.</p>
      </div>
    );
  }
  const needle = query.trim().toLowerCase();
  const visible = projects.filter(p => [p.name, p.description].some(text => text?.toLowerCase().includes(needle)));
  return (
    <>
      <label className={`library-search ${theme.border} ${theme.bgSecondary}`}>
        <Search size={17} aria-hidden="true" className={theme.textSecondary} />
        <input type="search" value={query} onChange={event => setQuery(event.target.value)}
          className="flex-1 min-w-0" placeholder="Find a project…" aria-label="Search projects" />
      </label>
      {!visible.length && (
        <p role="status" className={theme.textSecondary}>No matching projects. <button className="underline" onClick={() => setQuery('')}>Clear search</button></p>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {visible.map(p => (
          <button key={p.id} onClick={() => onOpenProject(p.id)} aria-label={`Open project ${p.name}`}
            className={`project-entry min-w-0 flex flex-col items-start gap-2 p-4 text-left rounded-xl border ${theme.border} ${theme.bgSecondary} hover:border-blue-500`}>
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
        ))}
      </div>
    </>
  );
}
