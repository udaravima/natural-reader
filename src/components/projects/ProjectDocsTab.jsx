import FolderTree from './FolderTree';
import { Folder } from 'lucide-react';
import ProjectHistory from './ProjectHistory';
import { SearchableSelect } from '../SearchableList';
import { useCallback, useEffect, useRef, useState } from 'react';
import ProjectDocRow from './ProjectDocRow';
import NameMatchDialog from './NameMatchDialog';
import BulkUploadPanel from './BulkUploadPanel';
import { useProjectFiling } from '../../hooks/useProjectFiling';
import { useBulkUpload } from '../../hooks/useBulkUpload';
import { isMoving } from '../../lib/docStateLabel';
import { filesFromDataTransfer, filesFromInput } from '../../lib/folderDrop';

// While a row is queued or being indexed, the list is re-read so its badge
// follows it to Indexed or Failed (V1 §6). One read at a time. A batch waits
// in the server's queue longer than ten minutes on a machine with no GPU, so
// the watch goes on while anything moves, slower after the first 200 reads; a
// document nothing will index (no job) doesn't keep it going.
const POLL_MS = 3000;
const SLOW_POLL_MS = 15000;
const FAST_POLLS = 200; // ~10 minutes

/**
 * A project's documents (A0 §10, V1 §6): one row per document — its current
 * version — with the history underneath. Contributors file their own uploads
 * in, upload new versions and restore old ones; Maintainers and Owners also
 * merge documents, delete old versions and remove documents, after a
 * confirmation. Filing a name or file the project already has asks first.
 * An admin who isn't a member sees counts only (A0 §5), so this says so.
 * Contributors also upload many files at once (Upload files, Upload folder, or a drop anywhere on the tab): the
 * plan shows what each becomes before anything is sent (BulkUploadPanel).
 */
export default function ProjectDocsTab({ theme, api, project, showToast, onOpenDoc, onRefused, onChanged }) {
  const [docs, setDocs] = useState(null);
  const [error, setError] = useState(null);
  const [mine, setMine] = useState([]);
  const [busy, setBusy] = useState(false);
  const member = project.my_role !== null;
  const { can } = project;

  const revision = useRef(0);
  const invalidate = useCallback(() => ++revision.current, []);
  const load = useCallback(async (poll = false) => {
    if (!member) return;
    const ticket = invalidate();
    try {
      const [inProject, all] = await Promise.all([
        api.documents(project.id),
        !poll && can.file_docs ? api.myDocs() : Promise.resolve([]),
      ]);
      if (ticket !== revision.current) return;
      setDocs(inProject);
      if (!poll) setMine(all.filter((d) => d.added_via === 'upload'));
      setError(null);
    } catch (e) {
      if (ticket === revision.current) setError(e.message);
    }
  }, [api, project.id, can.file_docs, member, invalidate]);

  useEffect(() => { load(); return () => { invalidate(); }; }, [load, invalidate]);

  // Whether a helper model is set up: Generate, "Write tags" and the upload's tick are offered only then.
  const [helperOn, setHelperOn] = useState(false);
  useEffect(() => {
    let live = true;
    if (member && api.helperOn) api.helperOn().then((on) => { if (live) setHelperOn(on); });
    return () => { live = false; };
  }, [api, member]);
  const [filterText, setFilterText] = useState('');
  const [activeTag, setActiveTag] = useState(null);

  const onLanded = useCallback(() => { load(); onChanged?.(); }, [load, onChanged]);
  const [folder, setFolder] = useState('');
  const [newFolder, setNewFolder] = useState(null);
  const [textMatches, setTextMatches] = useState(null);
  const search = async () => {
    const query = filterText.trim();
    setTextMatches({ query, pending: true });
    try {
      const ids = await api.findText(project.id, query);
      setTextMatches(previous => previous?.query === query ? { query, ids: new Set(ids) } : previous);
    } catch {
      setTextMatches(previous => previous?.query === query ? { query, error: true } : previous);
    }
  };
  const [flat, setFlat] = useState(false);
  const batch = useBulkUpload({ api, projectId: project.id, onLanded });
  const canPick = can.file_docs && batch.phase !== 'reading' && batch.phase !== 'sending';
  const filesInput = useRef(null);
  const folderInput = useRef(null);
  // React passes no boolean for an attribute it doesn't know; the folder picker needs webkitdirectory present.
  useEffect(() => { folderInput.current?.setAttribute('webkitdirectory', ''); }, [can.file_docs]);
  const pickIntoFolder = items => batch.pick(items.map(item => ({
    ...item, path: (flat ? '' : folder) + item.path,
  })), docs || [], can.remove_docs, project.upload_max_files);
  const picked = (e) => {
    const items = filesFromInput(e.target.files); // copied before the input is cleared, so the same pick works twice
    e.target.value = '';
    if (items.length) pickIntoFolder(items);
  };
  const [dragging, setDragging] = useState(false);
  const carriesFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
  const dropTarget = canPick ? {
    onDragOver: (e) => { if (carriesFiles(e)) { e.preventDefault(); setDragging(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop: (e) => {
      e.preventDefault();
      setDragging(false);
      filesFromDataTransfer(e.dataTransfer).then((items) => { if (items.length) pickIntoFolder(items); });
    },
  } : {};

  // A row the helper is writing tags for is moving too: its tags arrive on a later read (helper spec §5.4).
  const settling = (docs || []).some((d) => isMoving(d) || d.describing);
  const [pollTick, setPollTick] = useState(0);
  const polls = useRef(0);
  useEffect(() => {
    if (!settling) { polls.current = 0; return undefined; }
    if (busy || error) return undefined;
    let live = true;
    // The next read is scheduled only after this one finishes: no overlap.
    const timer = setTimeout(async () => {
      polls.current += 1;
      await load(true);
      if (live) setPollTick((n) => n + 1);
    }, polls.current < FAST_POLLS ? POLL_MS : SLOW_POLL_MS);
    return () => { live = false; clearTimeout(timer); };
  }, [settling, pollTick, load, busy, error]);

  // One action at a time across the tab. Any refusal reloads, because our
  // role may have changed; `ok` is a message or a function of the result.
  const run = useCallback(async (fn, ok) => {
    setBusy(true);
    try {
      const out = await fn();
      const message = typeof ok === 'function' ? ok(out) : ok;
      if (message) showToast(message, 3000);
      onChanged?.();
      return true;
    } catch (e) {
      showToast(e.message, 5000);
      onRefused?.();
      return false;
    } finally {
      await load();
      setBusy(false);
    }
  }, [load, onChanged, onRefused, showToast]);

  const filing = useProjectFiling({
    fileDoc: api.fileDoc,
    onFiled: (_filed, t) => { showToast(`Filed ${t.label} into ${project.name}.`, 3000); onChanged?.(); load(); },
    onError: (message) => { showToast(message, 5000); onRefused?.(); load(); },
  });

  if (!member) {
    return <p className={`text-xs ${theme.textMuted}`}>Only members can see this project&apos;s documents.</p>;
  }
  // Count across the project so filtering never hides a name collision.
  const names = new Map();
  const sameNames = new Map();
  for (const doc of docs || []) {
    const group = names.get(doc.name.trim().toLowerCase()) || [];
    group.push(doc);
    names.set(doc.name.trim().toLowerCase(), group);
  }
  for (const group of names.values()) {
    if (group.length > 1) group.forEach((doc, i) => sameNames.set(doc.id, `${i + 1} of ${group.length}`));
  }
  const unfiled = mine.filter((d) => !(d.projects || []).some((p) => p.id === project.id));
  const needle = filterText.trim().toLowerCase();
  const allFiles = docs || [];
  const directory = flat || needle || activeTag ? null : folder;
  const folders = new Map();
  for (const d of allFiles) {
    if (directory === null || !d.name.startsWith(directory)) continue;
    const next = d.name.slice(directory.length).split('/');
    if (next.length > 1) folders.set(next[0], (folders.get(next[0]) || 0) + 1);
  }
  const shown = allFiles.filter(d => directory === null || (d.name.startsWith(directory)
    && !d.name.slice(directory.length).includes('/'))).filter((d) => (!activeTag || (d.tags || []).includes(activeTag))
    && (!needle || textMatches?.ids?.has(d.id) || [d.name, d.description || '', ...(d.tags || [])].some((x) => x.toLowerCase().includes(needle))));
  const untagged = (docs || []).filter((d) => d.state === 'indexed' && !d.generated && !d.describing).length;
  const docsWord = (n) => (n === 1 ? '1 document' : `${n} documents`);
  const writeTags = () => run(() => api.describeMissing(project.id), (out) => `Writing tags for ${docsWord(out.queued)}.`);
  const pickButton = `px-3 py-2 text-sm font-medium rounded-lg border disabled:opacity-50 ${theme.border} ${theme.bg}`;
  return (
    <div role="region" aria-label={`Documents in ${project.name}`} {...dropTarget}
      className={`relative min-w-0 flex flex-col gap-2 ${dragging ? 'outline-dashed outline-2 outline-blue-500 rounded' : ''}`}>
      {dragging && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center rounded bg-blue-500/10 text-xs text-blue-500">
          Drop to upload to &quot;{project.name}&quot;
        </div>
      )}
      {can.file_docs && (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2">
            {unfiled.length > 0 && (
              <SearchableSelect theme={theme} value="" settle findLabel="Find a library document"
                options={[{ value: '', label: 'File a document…' },
                  ...unfiled.map((d) => ({ value: d.doc_id, label: d.file_name }))]}
                onChange={(id) => {
                  const d = unfiled.find((x) => x.doc_id === id);
                  if (d) filing.file({ projectId: project.id, projectName: project.name, docId: d.doc_id, label: d.file_name });
                }}
                disabled={busy || filing.busy}
                aria-label="File a document into this project" wrapperClassName="sm:max-w-xs"
                className={`min-w-0 max-w-full px-3 py-2 text-sm rounded-lg border ${theme.border} ${theme.bg}`}
              />
            )}
            <button className={pickButton} disabled={!canPick} onClick={() => setNewFolder('')}>New folder</button>
            <button onClick={() => filesInput.current?.click()} disabled={!canPick} className={pickButton}>Upload files</button>
            <button onClick={() => folderInput.current?.click()} disabled={!canPick} className={pickButton}>Upload folder</button>
            <input ref={filesInput} type="file" multiple hidden
              aria-label="Files to upload" onChange={picked} />
            <input ref={folderInput} type="file" multiple hidden aria-label="Folder to upload" onChange={picked} />
          </div>
          {newFolder !== null && <form className="flex flex-wrap gap-2 text-sm" onSubmit={e => {
            e.preventDefault();
            setFolder((flat ? '' : folder) + newFolder.trim() + '/');
            setFlat(false); setFilterText(''); setNewFolder(null);
          }}>
            <input aria-label="Folder name" placeholder="Folder name" value={newFolder} maxLength={255}
              className={`border rounded p-2 ${theme.bg} ${theme.border}`} onChange={e => setNewFolder(e.target.value)} />
            <button className="underline" disabled={!newFolder.trim() || /^[.]|[/:\\]|^node_modules$/.test(newFolder.trim())}>Use folder</button>
            <button type="button" onClick={() => setNewFolder(null)}>Cancel</button>
            <p className="w-full">The folder appears for everyone after the first file is uploaded.</p>
          </form>}
          <span className={`text-xs wrap-anywhere ${theme.textMuted}`}>Upload destination · {flat || !folder ? 'Project root' : folder}</span>
        </div>
      )}
      {folder && !docs?.length && <button onClick={() => setFolder('')}>Project root</button>}
      {api.history && member && (
        <ProjectHistory key={project.id} {...{ theme, api, project, busy, run, onOpenDoc }} />
      )}
      <BulkUploadPanel theme={theme} project={project} batch={batch} helperOn={helperOn} />
      {error && (
        <div role="alert" className="flex items-center gap-2 text-xs text-red-500">
          <span>{error}</span>
          <button onClick={() => load()} className="underline">Retry</button>
        </div>
      )}
      {docs === null ? (
        error ? null : <p className={`text-xs ${theme.textMuted}`}>Loading…</p>
      ) : docs.length === 0 ? (
        <p className={`text-xs ${theme.textMuted}`}>No documents in this project yet.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input type="search" value={filterText} maxLength={200} onChange={e => { setFilterText(e.target.value); setTextMatches(null); }}
              placeholder="Filter by name, tag or description" aria-label="Filter documents"
              className={`min-w-0 flex-1 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg}`} />
            {api.findText && needle && <button disabled={textMatches?.pending} onClick={search} className="underline text-xs min-h-10">
              {textMatches?.pending ? 'Searching…' : 'Include indexed text'}
            </button>}
            {textMatches?.error && <span role="alert">Text search unavailable.</span>}
            {textMatches?.ids && needle && <span role="status" className="text-xs">{textMatches.ids.size} content matches</span>}
            {activeTag && (
              <button onClick={() => setActiveTag(null)} aria-label={`Stop showing only ${activeTag}`}
                className="px-1.5 py-0.5 text-xs rounded bg-blue-500 text-white">{activeTag} ×</button>
            )}
            {can.file_docs && helperOn && untagged > 0 && (
              <button onClick={writeTags} disabled={busy} className={pickButton}>Write tags for {docsWord(untagged)}</button>
            )}
          </div>
          {(folder || allFiles.some(d => d.name.includes('/'))) && <nav aria-label="Project folders" className="grid gap-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <button className="underline min-h-10" onClick={() => { setFlat(false); setFolder(''); setFilterText(''); setActiveTag(null); }}>Project root</button>
              {!flat && folder.split('/').filter(Boolean).map((part, i, parts) =>
                <button key={i} className="min-h-10 wrap-anywhere" onClick={() => {
                  setFilterText(''); setActiveTag(null); setFolder(parts.slice(0, i+1).join('/') + '/');
                }}>› {part}</button>)}
              <button className="ms-auto underline min-h-10" aria-pressed={flat} onClick={() => setFlat(!flat)}>{flat ? 'Browse folders' : 'List all files'}</button>
            </div>
            <FolderTree docs={allFiles} current={folder} select={path => {
              setFolder(path); setFlat(false); setFilterText(''); setActiveTag(null);
            }} />
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {[...folders].sort(([a],[b]) => a.localeCompare(b, undefined, { numeric: true })).map(([part, count]) =>
                <button key={part} onClick={() => setFolder(folder + part + '/')}
                  className={`flex min-w-0 items-center gap-2 rounded-lg border p-3 text-left ${theme.border} ${theme.bgSecondary}`}>
                  <Folder size={18} className="shrink-0 text-blue-500" aria-hidden="true" />
                  <span className="truncate" title={part}>{part}</span><span className="ms-auto">{count}</span>
                </button>)}
            </div>
          </nav>}
          {shown.length === 0 && !folders.size && <p className={`text-xs ${theme.textMuted}`}>No documents match.</p>}
          {shown.map((d) => (
            <ProjectDocRow key={d.id} theme={theme} api={api} project={project} doc={d}
              documents={docs} sameNames={sameNames} mine={mine} busy={busy} run={run} onOpenDoc={onOpenDoc}
              helperOn={helperOn} activeTag={activeTag} onTag={(t) => setActiveTag(activeTag === t ? null : t)} />
          ))}
        </>
      )}
      {filing.dialog && <NameMatchDialog theme={theme} {...filing.dialog} />}
    </div>
  );
}
