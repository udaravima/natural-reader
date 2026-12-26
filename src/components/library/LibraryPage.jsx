import { SearchableSelect } from '../SearchableList';
import ScratchPlayground from '../../playground/ScratchPlayground';
import SectionTabs from '../SectionTabs';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Search, FolderOpen, FolderPlus, Share2, X, Check, Trash2, Loader2, BookOpen, Plus, Sparkles } from 'lucide-react';
import { apiFetch } from '../../utils/apiFetch';
import { describeRefusal } from '../../lib/apiErrors';
import ProjectsTab from './ProjectsTab';
import ProjectPage from '../projects/ProjectPage';
import NameMatchDialog from '../projects/NameMatchDialog';
import ShareDialog from './ShareDialog';
import { projectsApi } from '../../lib/projectsApi';
import { docStateLabel } from '../../lib/docStateLabel';
import { useProjectFiling } from '../../hooks/useProjectFiling';

// Typing pauses this long before a search-as-you-type request fires. Keeps
// GET /v1/docs?q=... from firing on every keystroke while staying fast
// enough that it reads as instant.
const SEARCH_DEBOUNCE_MS = 300;

function buildDocsPath({ q, projectId }) {
  const params = new URLSearchParams();
  if (q) params.set('q', q);
  if (projectId) params.set('project_id', projectId);
  const qs = params.toString();
  return qs ? `/v1/docs?${qs}` : '/v1/docs';
}

const DESCRIBE_POLL_MS = 5000; // how often the list is read again while the helper writes a row's tags

// Inline tag editor for a row the caller has in their library (uploaded or
// shared with them — both are their own entry). Adding or removing a chip
// PATCHes the whole replacement array in one shot — the backend
// dedupes/sorts it server-side, so the client doesn't need to.
function TagEditor({ doc, theme, onSave }) {
  const [draft, setDraft] = useState('');
  const tags = doc.tags || [];

  const addTag = () => {
    const t = draft.trim();
    if (!t || tags.includes(t)) { setDraft(''); return; }
    onSave([...tags, t]);
    setDraft('');
  };
  const removeTag = (t) => onSave(tags.filter((x) => x !== t));

  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((t) => (
        <span
          key={t}
          className={`flex items-center gap-1 px-1.5 py-0.5 rounded text-xs ${theme.bgTertiary} ${theme.textSecondary}`}
        >
          {t}
          <button onClick={() => removeTag(t)} aria-label={`Remove tag ${t}`} className="hover:text-red-500">
            <X size={14} />
          </button>
        </span>
      ))}
      <input
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
        placeholder="add tag"
        aria-label={`Add tag to ${doc.file_name}`}
        className={`px-1.5 py-0.5 text-xs rounded border ${theme.border} ${theme.bg} w-20`}
      />
      <button
        onClick={addTag}
        aria-label={`Confirm add tag to ${doc.file_name}`}
        className={`hover:text-blue-500 ${theme.textSecondary}`}
      >
        <Check size={14} />
      </button>
    </div>
  );
}

// The tags the helper model wrote for this content that aren't among the caller's own (helper spec §5.4): lighter
// chips; on a row in my library one tap keeps a tag as my own. `onKeep` is absent for a row I can't retag.
function SuggestedTags({ doc, theme, onKeep }) {
  const tags = doc.suggested_tags || [];
  if (!tags.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {tags.map((t) => (onKeep ? (
        <button key={t} onClick={() => onKeep(t)} aria-label={`Keep the suggested tag ${t}`} title="Keep as my tag"
          className={`flex items-center gap-0.5 px-1.5 py-0.5 rounded text-xs border border-dashed ${theme.border} ${theme.textMuted} hover:text-blue-500`}>
          <Plus size={9} /> {t}
        </button>
      ) : (
        <span key={t} className={`px-1.5 py-0.5 rounded text-xs border border-dashed ${theme.border} ${theme.textMuted}`}>{t}</span>
      )))}
    </div>
  );
}

// One chip per project where this content is the CURRENT version (V1 §5.2),
// with the version that project is on; the name opens the project. Projects
// govern their documents (A0 §5): × where the caller may remove documents —
// it removes the document with its history, so several versions are named
// first (V1 §6); "+ project" offers only projects the caller may file into.
function ProjectChips({ doc, projects, theme, onLink, onUnlink, onOpenProject, busy }) {
  const [confirm, setConfirm] = useState(null);
  const linked = doc.projects || [];
  const linkedIds = new Set(linked.map((p) => p.id));
  const removableIds = new Set((projects || []).filter((p) => p.can?.remove_docs).map((p) => p.id));
  const addable = (projects || []).filter((p) => p.can?.file_docs && !linkedIds.has(p.id));
  const remove = (p) => { setConfirm(null); onUnlink(doc, p); };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex flex-wrap items-center gap-1">
        <FolderOpen size={14} className={theme.textSecondary} />
        {linked.length === 0 && <span className={theme.textSecondary}>No project</span>}
        {linked.map((p) => (
          <span key={p.document_id ?? p.id} className={`flex items-center gap-1 px-1.5 py-0.5 rounded ${theme.bgTertiary} ${theme.textSecondary}`}>
            <button onClick={() => onOpenProject?.(p.id)} aria-label={`Open project ${p.name}`} className="hover:text-blue-500">
              {p.name}{p.path && ` · ${p.path}`}
            </button>
            {p.version != null && <span>· v{p.version}</span>}
            {removableIds.has(p.id) && (
              <button
                onClick={() => (p.path || (p.versions_count || 1) > 1 ? setConfirm(p.document_id ?? p.id) : remove(p))}
                aria-label={`Remove ${p.path || doc.file_name} from ${p.name}`}
                disabled={busy}
                className="-m-1 p-[7px] hover:text-red-500 disabled:opacity-50 disabled:cursor-default"
              >
                <X size={14} />
              </button>
            )}
          </span>
        ))}
        {doc.added_via === 'upload' && addable.length > 0 && (
          <SearchableSelect theme={theme} value="" settle findLabel="Find a project"
            onChange={(id) => { if (id) onLink(doc, id); }}
            aria-label={`Add ${doc.file_name} to project`} disabled={busy}
            options={[{ value: '', label: '+ project' }, ...addable.map((p) => ({ value: p.id, label: p.name }))]}
            wrapperClassName="max-w-[10rem]"
            className={`max-w-[10rem] px-1.5 py-0.5 text-xs rounded border ${theme.border} ${theme.bg}`} />
        )}
      </div>
      {linked.filter((p) => (p.document_id ?? p.id) === confirm).map((p) => (
        <span key={p.id} className="flex flex-wrap items-center gap-2">
          <span className={theme.textSecondary}>{`Remove ${p.path || doc.file_name} and its ${p.versions_count} versions from ${p.name}?`}</span>
          <button onClick={() => remove(p)} aria-label={`Confirm remove from ${p.name}`} className="underline text-red-500">Confirm remove</button>
          <button onClick={() => setConfirm(null)} className="underline">Cancel</button>
        </span>
      ))}
    </div>
  );
}

// Inline "New project" card. Name is required (the server caps it at 200
// characters); an empty description is sent as null. The card stays open with
// what was typed when the server refuses, so nothing has to be re-entered.
function NewProjectForm({ theme, busy, onCreate, onCancel }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const canCreate = name.trim().length > 0 && !busy;

  const submit = (e) => {
    e.preventDefault();
    if (canCreate) onCreate({ name: name.trim(), description: description.trim() || null });
  };

  return (
    <form
      onSubmit={submit}
      onKeyDown={(e) => { if (e.key === 'Escape' && !busy) onCancel(); }}
      aria-label="New project"
      className={`flex flex-col gap-2 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}
    >
      <h2 className="text-lg font-semibold">Create a project</h2>
      <div className="flex flex-wrap gap-2">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Project name"
          aria-label="Project name"
          maxLength={200}
          autoFocus
          disabled={busy}
          className={`flex-1 min-w-[160px] px-2 py-1.5 text-xs rounded-lg border ${theme.border} ${theme.bg} ${theme.text}`}
        />
        <input
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Description (optional)"
          aria-label="Project description"
          disabled={busy}
          className={`flex-[2] min-w-[200px] px-2 py-1.5 text-xs rounded-lg border ${theme.border} ${theme.bg} ${theme.text}`}
        />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className={`text-xs ${theme.textMuted}`}>
          You’ll own this project. Add files from the Documents tab.
        </p>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onCancel}
            disabled={busy}
            className={`px-2 py-1 text-xs rounded ${theme.textSecondary} hover:text-red-500 disabled:opacity-50`}
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canCreate}
            className="flex items-center gap-1 px-2.5 py-1 text-xs rounded bg-blue-500 text-white hover:bg-blue-600 disabled:opacity-50 disabled:cursor-default"
          >
            {busy ? <><Loader2 size={12} className="animate-spin" /> Creating…</> : 'Create'}
          </button>
        </div>
      </div>
    </form>
  );
}

/**
 * Library: a flat list/search/filter view over every document the caller
 * can read — rows in my library (uploaded by me, or shared with me) plus
 * documents reached only through a project I can see. No chat wiring —
 * that's Phase 1. A row I have in my library gets inline tag editing, a
 * remove-from-my-library control, and (if I uploaded it) a project chip
 * selector; removing only ever affects my own copy, never anyone else's
 * entry or a project's placement. A row I only see via a project has
 * neither: it isn't mine to remove or retag. Every row can be opened in the
 * reader (`onOpen(doc)`, which resolves once it's open or has failed with a
 * notice): anything listed here is something I can read. "New project"
 * creates a project I own; `onProjectsChanged` tells the reader to refresh
 * its project picker. `onAskProject({ id, name })` (when chat is available)
 * is what a project page's "Ask about this project" calls.
 * The Projects tab lists my projects; a project page manages its documents, members and activity (A0).
 * A project shows only its current version; a row of mine that a project has moved past says so (V1 §6).
 */
export default function LibraryPage({ theme, apiHost, apiPort, showToast, onProjectsChanged, onOpen, onAskProject, currentUserId, isAdmin = false }) {
  const [docsFailed, setDocsFailed] = useState(false);
  const [projectsFailed, setProjectsFailed] = useState(false);
  const [docs, setDocs] = useState(null);
  const [projects, setProjects] = useState(null);
  const [search, setSearch] = useState('');
  const [projectFilter, setProjectFilter] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  // doc_id whose DELETE is currently in flight — drives the busy state on the
  // confirm button so a click clearly registers (and can't be double-fired).
  const [deletingId, setDeletingId] = useState(null);
  // doc_id whose project link/unlink is currently in flight — disables that
  // row's add-select and × buttons so a double-click can't fire a second
  // request (a project owner double-clicking × would otherwise see a false
  // "Update failed: HTTP 404" toast from the second, already-unlinked DELETE).
  const [linkingId, setLinkingId] = useState(null);
  // doc_id being fetched and opened — disables its Open button meanwhile.
  const [openingId, setOpeningId] = useState(null);
  const [creatingProject, setCreatingProject] = useState(false);
  const [projectBusy, setProjectBusy] = useState(false);
  const [view, setView] = useState('projects');
  const [openProjectId, setOpenProjectId] = useState(null);
  const [shareDocId, setShareDocId] = useState(null);
  const api = useMemo(() => projectsApi(apiHost, apiPort), [apiHost, apiPort]);
  // Monotonic id so out-of-order responses can't clobber the list: fast typing
  // across debounce windows can leave two GET /v1/docs in flight, and if the
  // earlier one resolves last its stale results would overwrite the newer query.
  const reqIdRef = useRef(0);

  const loadDocs = useCallback(async (q, projectId) => {
    const reqId = ++reqIdRef.current;
    try {
      const res = await apiFetch(apiHost, apiPort, buildDocsPath({ q, projectId }));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (reqId === reqIdRef.current) {
        setDocsFailed(false);
        setDocs(data);
      }
    } catch (e) {
      if (reqId !== reqIdRef.current) return; // a newer request superseded this one
      setDocsFailed(true);
      setDocs([]);
      showToast(`Could not load documents: ${e.message}`, 5000);
    }
  }, [apiHost, apiPort, showToast]);

  const loadProjects = useCallback(async () => {
    try {
      const res = await apiFetch(apiHost, apiPort, '/v1/projects');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const list = await res.json();
      setProjectsFailed(false);
      setProjects(list);
      return list;
    } catch (e) {
      setProjectsFailed(true);
      setProjects([]);
      showToast(`Could not load projects: ${e.message}`, 5000);
    }
  }, [apiHost, apiPort, showToast]);

  useEffect(() => { loadProjects(); }, [loadProjects]);

  // Whether a helper model is set up: Generate is offered only then (helper spec §5.4).
  const [helperOn, setHelperOn] = useState(false);
  useEffect(() => {
    let live = true;
    api.helperOn().then((on) => { if (live) setHelperOn(on); });
    return () => { live = false; };
  }, [api]);

  // Debounced search-as-you-type: an empty query fires immediately (initial
  // load, or clearing the box); a non-empty one waits out the debounce.
  useEffect(() => {
    const delay = search ? SEARCH_DEBOUNCE_MS : 0;
    const t = setTimeout(() => loadDocs(search, projectFilter), delay);
    return () => clearTimeout(t);
  }, [search, projectFilter, loadDocs]);

  // While the helper writes a row's tags, the list is read again now and then so they show when they land.
  const describing = (docs || []).some((d) => d.describing);
  useEffect(() => {
    if (!describing) return undefined;
    const t = setTimeout(() => loadDocs(search, projectFilter), DESCRIBE_POLL_MS);
    return () => clearTimeout(t);
  }, [describing, docs, search, projectFilter, loadDocs]);

  const describeDoc = async (doc) => {
    try {
      await api.describeMine(doc.doc_id);
      showToast(`Writing tags for ${doc.file_name}.`, 3000);
      await loadDocs(search, projectFilter);
    } catch (e) {
      showToast(e.message, 5000);
    }
  };

  const patchDoc = async (doc, body) => {
    try {
      const res = await apiFetch(apiHost, apiPort, `/v1/docs/${doc.doc_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await describeRefusal(res));
      await loadDocs(search, projectFilter);
    } catch (e) {
      showToast(`Update failed: ${e.message}`, 5000);
    }
  };

  // Filing (V1 §4.2): a name or file the project already has asks first.
  const filing = useProjectFiling({
    fileDoc: api.fileDoc,
    onFiled: async () => { await loadDocs(search, projectFilter); },
    onError: async (message) => {
      showToast(`Update failed: ${message}`, 5000);
      await loadProjects(); // our role may have changed; refresh `can` so stale controls go away
    },
  });
  const linkDoc = async (doc, projectId) => {
    const p = (projects || []).find((x) => x.id === projectId);
    setLinkingId(doc.doc_id);
    try {
      await filing.file({ projectId, projectName: p?.name || 'the project', docId: doc.doc_id, label: doc.file_name });
    } finally {
      setLinkingId(null);
    }
  };
  // × removes the project's document — with its history (V1 §5.2).
  const unlinkDoc = async (doc, chip) => {
    setLinkingId(doc.doc_id);
    try {
      const res = await apiFetch(apiHost, apiPort,
        `/v1/projects/${chip.id}/documents/${chip.document_id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await describeRefusal(res));
      await loadDocs(search, projectFilter);
    } catch (e) {
      showToast(`Update failed: ${e.message}`, 5000);
      await loadProjects();
    } finally {
      setLinkingId(null);
    }
  };

  const createProject = async (body) => {
    setProjectBusy(true);
    try {
      const res = await apiFetch(apiHost, apiPort, '/v1/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error(await describeRefusal(res));
      setCreatingProject(false);
      showToast(`Project "${body.name}" created.`, 3000);
      await loadProjects();
      onProjectsChanged?.();
    } catch (e) {
      showToast(`Could not create project: ${e.message}`, 5000);
    } finally {
      setProjectBusy(false);
    }
  };

  // A change made on a project page (filed/removed a document, left, deleted)
  // can alter document chips and the project list, so reload both; a filter on
  // a project that has vanished is dropped.
  const projectsChanged = async () => {
    const list = await loadProjects();
    const filter = list && projectFilter && !list.some((p) => p.id === projectFilter) ? '' : projectFilter;
    if (filter !== projectFilter) setProjectFilter('');
    await loadDocs(search, filter);
    onProjectsChanged?.();
  };

  const openDoc = async (doc) => {
    setOpeningId(doc.doc_id);
    try {
      await onOpen(doc);
    } finally {
      setOpeningId(null);
    }
  };

  const deleteDoc = async (doc) => {
    setDeletingId(doc.doc_id);
    try {
      const res = await apiFetch(apiHost, apiPort, `/v1/docs/${doc.doc_id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(await describeRefusal(res));
      setDeleteTarget(null);
      await loadDocs(search, projectFilter);
    } catch (e) {
      showToast(`Delete failed: ${e.message}`, 5000);
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className={`library-page min-w-0 h-full w-full overflow-y-auto ${theme.bg} ${theme.text}`}>
      <div className="max-w-6xl mx-auto px-4 md:px-8 py-5 md:py-9 flex flex-col gap-4">
        <div className="flex flex-wrap gap-2 items-center justify-between">
          <h1 className="reader-title flex items-center gap-2">
            <FolderOpen size={26} className="text-blue-500" />
            Library
          </h1>
          {!creatingProject && !openProjectId && (
            <button
              onClick={() => setCreatingProject(true)}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-700`}
            >
              <FolderPlus size={14} /> New project
            </button>
          )}
        </div>

        {creatingProject && !openProjectId && (
          <NewProjectForm
            theme={theme}
            busy={projectBusy}
            onCreate={createProject}
            onCancel={() => setCreatingProject(false)}
          />
        )}

        {openProjectId ? (
          <ProjectPage
            theme={theme} apiHost={apiHost} apiPort={apiPort} projectId={openProjectId}
            currentUserId={currentUserId} showToast={showToast} isAdmin={isAdmin}
            onBack={() => setOpenProjectId(null)}
            backLabel={view === 'projects' ? 'Projects' : 'Documents'}
            onChanged={projectsChanged}
            onOpenDoc={onOpen ? openDoc : undefined}
            onAskProject={onAskProject}
          />
        ) : (
        <SectionTabs label="Library sections" theme={theme}
          tabs={[['projects', 'Projects'], ['documents', 'Documents'], ['playground', 'Playground']]}
          active={view} onSelect={setView}>
        {view === 'playground' ? (
          <section data-own-keys>
            <h2 className="font-semibold text-lg">Python playground</h2>
            <a href="?playground" target="_blank" rel="noopener noreferrer" className="underline text-sm">New workspace in another tab</a>
            <ScratchPlayground workspace={theme} />
          </section>
        ) : view === 'projects' && projectsFailed ? (
          <div role="alert">Projects could not be loaded. <button className="underline" onClick={loadProjects}>Retry projects</button></div>
        ) : view === 'projects' ? (
          <ProjectsTab api={api} reload={loadProjects} theme={theme} projects={projects} onOpenProject={setOpenProjectId} />
        ) : (
          <>
        {/* Search + project filter */}
        <div className="flex flex-wrap items-center gap-2">
          <div className={`library-search ${theme.border} ${theme.bgSecondary} flex-1 min-w-[200px]`}>
            <Search size={14} className={theme.textSecondary} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search documents…"
              aria-label="Search documents"
              className={`flex-1 min-w-0 bg-transparent ${theme.text}`}
            />
          </div>
          <SearchableSelect theme={theme} value={projectFilter} onChange={setProjectFilter}
            aria-label="Filter by project" findLabel="Find a project" wrapperClassName="sm:max-w-xs"
            options={[{ value: '', label: 'All projects' }, ...(projects || []).map((p) => ({ value: p.id, label: p.name }))]}
            className={`max-w-full px-3 min-h-11 text-sm rounded-xl border ${theme.border} ${theme.bg}`} />
        </div>

        {/* Document rows */}
        {docsFailed ? (
          <div role="alert">Documents could not be loaded. <button className="underline" onClick={() => loadDocs(search, projectFilter)}>Retry documents</button></div>
        ) : docs === null ? (
          <p className={`text-xs ${theme.textMuted}`}>Loading…</p>
        ) : docs.length === 0 ? (
          <div className={`library-empty ${theme.textSecondary}`}>
            <BookOpen size={34} className="text-blue-500" aria-hidden="true" />
            <p role="status" className={`font-semibold ${theme.text}`}>No documents found.</p>
            {search || projectFilter
              ? <button className="underline" onClick={() => { setSearch(''); setProjectFilter(''); }}>Clear filters</button>
              : <p>Documents you index in the reader and files shared with you will appear here.</p>}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {docs.map((doc) => {
              const deleting = deleteTarget === doc.doc_id;
              return (
                <div
                  key={doc.doc_id}
                  data-testid={`doc-row-${doc.doc_id}`}
                  className={`flex flex-col gap-2 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2 min-w-0 flex-1 basis-72">
                      <span className="text-base font-semibold wrap-anywhere">{doc.file_name}</span>
                      <span className={`text-xs px-1.5 py-0.5 rounded ${theme.bgTertiary} ${theme.textSecondary}`}>
                        {docStateLabel(doc)}
                      </span>
                      {doc.added_via === 'shared' && (
                        <span className="flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-500">
                          <Share2 size={14} /> shared by {doc.shared_by?.name || 'someone'}
                        </span>
                      )}
                      {!doc.in_library && (
                        <span className="flex items-center gap-1 text-xs px-1.5 py-0.5 rounded bg-blue-500/10 text-blue-600">
                          <FolderOpen size={14} /> via project
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-3 min-w-0">
                      {doc.added_via === 'upload' && (
                        <button
                          onClick={() => setShareDocId(shareDocId === doc.doc_id ? null : doc.doc_id)}
                          aria-label={`Share ${doc.file_name}`}
                          className={`flex items-center gap-1 text-xs hover:text-blue-500 ${theme.textSecondary}`}
                        >
                          <Share2 size={14} /> Share
                        </button>
                      )}
                      {doc.state === 'attachment' && <button className="underline" onClick={() =>
                        api.downloadFile(doc.doc_id, doc.file_name).catch(error => showToast(error.message, 5000))}>Download</button>}
                      {doc.state !== 'attachment' && onOpen && (
                        <button
                          onClick={() => openDoc(doc)}
                          disabled={openingId !== null}
                          aria-label={`Open ${doc.file_name}`}
                          className="flex items-center gap-1 px-3 py-1.5 text-sm rounded-lg bg-blue-600 text-white hover:bg-blue-600 disabled:opacity-50 disabled:cursor-default"
                        >
                          {openingId === doc.doc_id
                            ? <Loader2 size={14} className="animate-spin" />
                            : <BookOpen size={14} />}
                          Open
                        </button>
                      )}
                      {doc.in_library && (
                        deleting ? (
                          <span className="flex flex-wrap items-center gap-2">
                            {deletingId === doc.doc_id ? (
                              <button
                                disabled
                                className="flex items-center gap-1 text-xs text-red-500 cursor-default"
                              >
                                <Loader2 size={14} className="animate-spin" /> Removing…
                              </button>
                            ) : (
                              <>
                                <span className={`text-xs ${theme.textSecondary}`}>
                                  Remove from your library? People and projects that have it keep their copies.
                                </span>
                                <button onClick={() => deleteDoc(doc)} className="text-xs underline text-red-500">
                                  Confirm remove
                                </button>
                                <button onClick={() => setDeleteTarget(null)} className="text-xs underline">
                                  Cancel
                                </button>
                              </>
                            )}
                          </span>
                        ) : (
                          <button
                            onClick={() => setDeleteTarget(doc.doc_id)}
                            aria-label={`Remove ${doc.file_name} from my library`}
                            className={`shrink-0 hover:text-red-500 ${theme.textSecondary}`}
                          >
                            <Trash2 size={16} />
                          </button>
                        )
                      )}
                    </div>
                  </div>

                  {doc.description && <p className={`text-xs break-words ${theme.textSecondary}`}>{doc.description}</p>}

                  <div className="text-xs">
                    <ProjectChips
                      doc={doc}
                      projects={projects}
                      theme={theme}
                      onLink={linkDoc}
                      onUnlink={unlinkDoc}
                      onOpenProject={setOpenProjectId}
                      busy={linkingId === doc.doc_id}
                    />
                  </div>
                  {(doc.newer_in || []).map((n) => (
                    <div key={n.document_id} className={`flex flex-wrap items-center gap-1 text-xs ${theme.textMuted}`}>
                      <span>{n.project.name} has a newer version (v{n.current_version})</span>
                      {onOpen && (
                        <button onClick={() => openDoc({ doc_id: n.current_doc_id, file_name: n.current_name })}
                          aria-label={`Open current version from ${n.project.name}`} className="underline font-bold">
                          Open current
                        </button>
                      )}
                    </div>
                  ))}

                  {shareDocId === doc.doc_id && (
                    <ShareDialog theme={theme} api={api} doc={doc} showToast={showToast} isAdmin={isAdmin} onClose={() => setShareDocId(null)} />
                  )}

                  <SuggestedTags doc={doc} theme={theme}
                    onKeep={doc.in_library ? (t) => patchDoc(doc, { tags: [...(doc.tags || []), t] }) : undefined} />
                  {(doc.describing || (doc.in_library && helperOn && doc.state === 'indexed' && !doc.generated)) && (
                    <div className="flex items-center gap-2 text-xs">
                      {doc.describing ? (
                        <span className={theme.textMuted}>Writing tags…</span>
                      ) : (
                        <button onClick={() => describeDoc(doc)} aria-label={`Generate tags for ${doc.file_name}`}
                          className={`flex items-center gap-1 hover:text-blue-500 ${theme.textSecondary}`}>
                          <Sparkles size={14} /> Generate tags
                        </button>
                      )}
                    </div>
                  )}
                  {doc.in_library ? (
                    <TagEditor doc={doc} theme={theme} onSave={(tags) => patchDoc(doc, { tags })} />
                  ) : (
                    (doc.tags || []).length > 0 && (
                      <div className="flex flex-wrap gap-1">
                        {doc.tags.map((t) => (
                          <span key={t} className={`px-1.5 py-0.5 rounded text-xs ${theme.bgTertiary} ${theme.textSecondary}`}>
                            {t}
                          </span>
                        ))}
                      </div>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}
          </>
        )}
        </SectionTabs>
        )}
      </div>
      {filing.dialog && <NameMatchDialog theme={theme} {...filing.dialog} />}
    </div>
  );
}
