import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { projectsApi } from '../../lib/projectsApi';

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

/**
 * Every project on the server (A0 §10): owners, counts, an "Ownerless only"
 * filter, Open (the project page with admin powers) and, for a project whose
 * last Owner was deleted, "Add me as Owner" — the recovery path. The server
 * logs an admin adding themselves at WARNING.
 */
export function AdminProjectsSection({ theme, apiHost, apiPort, currentUserId, showToast, onOpenProject, reloadKey = 0 }) {
  const api = useMemo(() => projectsApi(apiHost, apiPort), [apiHost, apiPort]);
  const [ownerlessOnly, setOwnerlessOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [rows, setRows] = useState(null);
  const [busyId, setBusyId] = useState(null);
  const [error, setError] = useState(null);
  const reqId = useRef(0); // only the latest request may set rows/error

  const load = useCallback(async () => {
    const id = ++reqId.current;
    try {
      const data = await api.adminProjects(ownerlessOnly);
      if (id !== reqId.current) return;
      setRows(data);
      setError(null);
    } catch (e) {
      if (id !== reqId.current) return;
      setError(e.message);
    }
  }, [api, ownerlessOnly]);

  useEffect(() => { load(); }, [load, reloadKey]);

  const recover = async (p) => {
    if (!window.confirm(`Give yourself Owner access to ${p.name}?`)) return;
    setBusyId(p.id);
    try {
      await api.putMember(p.id, currentUserId, 'owner');
      showToast(`You're now an Owner of ${p.name}.`, 4000);
    } catch (e) {
      showToast(e.message, 5000);
    } finally {
      setBusyId(null);
      await load();
    }
  };

  const needle = search.trim().toLowerCase();
  const visible = rows?.filter(p => [p.name, ...p.owners.map(o => o.name)].some(n => n?.toLowerCase().includes(needle)));
  return (
    <section className="flex flex-col gap-3" aria-label="Projects">
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-bold uppercase tracking-wider text-blue-500">Projects</h2>
        <button aria-label="Ownerless only" aria-pressed={ownerlessOnly} onClick={() => setOwnerlessOnly(!ownerlessOnly)}
          className={`min-h-11 md:min-h-0 rounded-full border px-3 py-1 text-xs ${ownerlessOnly ? 'bg-blue-700 text-white' : theme.border}`}>
          {ownerlessOnly && '✓ '}Ownerless only
        </button>
      </div>
      <input type="search" aria-label="Search projects and owners" placeholder="Find a project or owner…"
        className={`min-h-11 md:min-h-0 rounded-lg border p-2 text-sm ${theme.bg} ${theme.border}`}
        value={search} onChange={e => setSearch(e.target.value)} />
      {error && (
        <p role="alert" className="text-xs text-red-500 flex items-center gap-2">
          Could not load projects: {error}
          <button onClick={load} className="min-h-11 md:min-h-0 underline">Retry</button>
        </p>
      )}
      {rows === null ? (
        error ? null : <p className={`text-xs ${theme.textMuted}`}>Loading…</p>
      ) : rows.length === 0 && error ? null : rows.length === 0 ? (
        <p className={`text-xs ${theme.textMuted}`}>{ownerlessOnly ? 'No ownerless projects.' : 'No projects yet.'}</p>
      ) : !visible.length ? <p>No matching projects.</p> : <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {visible.map((p) => (
        <div key={p.id} className={`flex min-w-0 flex-col justify-between gap-1 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary} text-xs`}>
          <span className="flex flex-col gap-0.5 min-w-0">
            <span className="font-bold truncate">{p.name}</span>
            <span className={`truncate text-xs ${theme.textMuted}`}>
              {p.ownerless
                ? <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500">No owner</span>
                : p.owners.map((o) => o.name).join(', ')}
            </span>
            <span className={`truncate text-xs ${theme.textMuted}`}>{plural(p.member_count, 'member')} · {plural(p.doc_count, 'document')}</span>
          </span>
          <span className="flex items-center gap-2 shrink-0">
            <button onClick={() => onOpenProject(p.id)} aria-label={`Open ${p.name}`} className="min-h-11 md:min-h-0 underline">Open</button>
            {p.ownerless && (
              <button onClick={() => recover(p)} disabled={busyId !== null} aria-label={`Add me as Owner of ${p.name}`}
                className="min-h-11 md:min-h-0 underline text-green-600 disabled:opacity-50">
                {busyId === p.id ? <Loader2 size={12} className="animate-spin" /> : 'Add me as Owner'}
              </button>
            )}
          </span>
        </div>
      ))}</div>}
    </section>
  );
}
