import PlaygroundLauncher from '../../playground/PlaygroundLauncher';
import ProjectPreview from './ProjectPreview';
import { SearchableSelect } from '../SearchableList';
import { useRef, useState } from 'react';
import { BookOpen, ChevronDown, ChevronRight, MoreHorizontal, X } from 'lucide-react';
import VersionHistory from './VersionHistory';
import DocTags from './DocTags';
import { useMenuDismiss } from '../../hooks/useMenuDismiss';
import { docStateLabel } from '../../lib/docStateLabel';

const count = (n) => (n === 1 ? '1 version' : `${n} versions`);

/**
 * One document in a project (V1 spec §6): its current version, a version
 * count that expands into the history, and a ⋯ menu with Upload new version
 * (Contributor+) and Mark as newer version of… (Maintainer+). × removes the
 * document with its history (Maintainer+), after a confirmation. The ⋯ menu
 * closes on Escape (the focus goes back to ⋯), on a click anywhere outside
 * ⋯ and the menu, and on ⋯ again; ⋯ reports aria-expanded.
 */
export default function ProjectDocRow({ theme, api, project, doc, documents, sameNames, mine, busy, run, onOpenDoc,
  helperOn = false, activeTag = null, onTag = () => {} }) {
  const { can } = project;
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const menuRef = useRef(null);      // ⋯ and its menu: a click inside is not "outside"
  const menuButtonRef = useRef(null);
  const [newName, setNewName] = useState(doc.name);
  const [panel, setPanel] = useState(null); // 'upload' | 'merge' | 'remove'
  const [file, setFile] = useState(null);
  const [fromLibrary, setFromLibrary] = useState('');
  const [note, setNote] = useState('');
  const [mergeInto, setMergeInto] = useState('');

  useMenuDismiss({ open: menu, onClose: () => setMenu(false), wrapRef: menuRef, openerRef: menuButtonRef });

  const close = () => { setPanel(null); setFile(null); setFromLibrary(''); setNote(''); setMergeInto(''); };
  const after = (ok) => { if (ok) close(); };
  const choose = (p) => { setMenu(false); setPanel(p); };
  // Build candidate lists only for an open editor. Scanning both lists
  // for every collapsed row makes a large project quadratic to render.
  const libraryChoices = panel === 'upload' ? mine.filter((m) => m.doc_id !== doc.doc_id) : [];
  const others = panel === 'merge' ? documents.filter((o) => o.id !== doc.id) : [];
  const sameName = sameNames.get(doc.id);
  const label = sameName ? [doc.name, sameName, `v${doc.version}`, doc.updated_by?.name].filter(Boolean).join(' · ') : doc.name;
  const fileInput = useRef(null);
  // A document with no job that isn't indexed: nothing will index it by itself (an upload interrupted before the
  // queue existed, or a failure). Queuing it again changes no content.
  const [preview, setPreview] = useState(false);
  const attachment = doc.state === 'attachment';
  const canRetry = !attachment && can.file_docs && !doc.queued && doc.state !== 'indexed';
  const retry = () => run(() => api.reindex(doc.doc_id), `${doc.name} is queued for indexing.`);
  const target = others.find((o) => o.id === mergeInto);

  const upload = async () => {
    const uploadName = file ? file.name : libraryChoices.find((m) => m.doc_id === fromLibrary)?.file_name || doc.name;
    after(await run(
      () => (file ? api.uploadVersion(project.id, doc.id, file, note) : api.versionFromLibrary(project.id, doc.id, fromLibrary, note)),
      (out) => (out.restored_from
        ? `That file matched v${out.restored_from}, so it was restored as v${out.version}.`
        : `${uploadName} is now v${out.version}${out.state === 'indexed' ? '' : ' (indexing…)'}.`),
    ));
  };

  return (
    <div className={`flex min-w-0 flex-col gap-1 p-2 rounded-lg border ${theme.border} ${theme.bgSecondary}`}>
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="min-w-0 wrap-anywhere text-sm font-semibold max-sm:w-full">{doc.name}</span>
          {sameName && (
            <span className={`rounded px-2 py-1 text-xs wrap-anywhere ${theme.bgTertiary} ${theme.textSecondary}`}>
              Same filename · {sameName}{doc.updated_by?.name && ` · ${doc.updated_by.name}`}
            </span>
          )}
          <span className={`text-xs px-1.5 py-0.5 rounded ${theme.bgTertiary} ${doc.state === 'failed' ? 'text-red-500' : theme.textSecondary}`}
            title={doc.state === 'failed' && doc.error_message ? doc.error_message : undefined}>{docStateLabel(doc)}</span>
          <button onClick={() => setOpen(!open)} aria-label={`History of ${label}`} aria-expanded={open}
            className={`flex items-center text-xs ${theme.textSecondary} hover:text-blue-500`}>
            {open ? <ChevronDown size={10} /> : <ChevronRight size={10} />}v{doc.version} · {count(doc.versions_count)}
          </button>
        </span>
        <span className="ml-auto flex flex-wrap justify-end items-center gap-2">
          {canRetry && (
            <button onClick={retry} disabled={busy} aria-label={`Retry indexing ${label}`}
              className={`px-2 py-0.5 text-xs rounded border ${theme.border} hover:text-blue-500`}>
              Retry index
            </button>
          )}
          {api.readFile && !attachment && /\.py$/i.test(doc.name) && (
            <PlaygroundLauncher key={doc.doc_id} theme={theme} label="Playground" filename={label}>
              <ProjectPreview editorOnly projectId={project.id} documents={documents} api={api} doc={doc} />
            </PlaygroundLauncher>
          )}
          {api.readFile && (attachment ? /\.(png|jpe?g|webp)$/i.test(doc.name) : !/\.(pdf|md|markdown|txt)$/i.test(doc.name)) &&
            <button className="underline text-xs min-h-10" aria-expanded={preview} onClick={() => setPreview(!preview)}>
              {preview ? 'Close preview' : 'Preview'}
            </button>}
          {attachment && <button className="underline text-xs min-h-10" disabled={busy}
            onClick={() => run(() => api.downloadFile(doc.doc_id, doc.name), 'Downloaded file.')}>Download</button>}
          {!attachment && onOpenDoc && (
            <button onClick={() => onOpenDoc({ doc_id: doc.doc_id, file_name: doc.name, ...((doc.name.includes('/') || /\.py$/i.test(doc.name)) && { projectId: project.id }) })} aria-label={`Open ${label}`}
              className="flex items-center gap-1 px-2 py-0.5 text-xs rounded bg-blue-500 text-white hover:bg-blue-600">
              <BookOpen size={10} /> Open
            </button>
          )}
          {can.file_docs && (
            <span ref={menuRef} className="relative flex">
              <button ref={menuButtonRef} onClick={() => setMenu(!menu)} aria-label={`More actions for ${label}`}
                aria-haspopup="menu" aria-expanded={menu}
                disabled={busy} className={`p-1.5 hover:text-blue-500 disabled:opacity-50 ${theme.textSecondary}`}>
                <MoreHorizontal size={16} />
              </button>
              {menu && (
                <span role="menu" className={`absolute right-0 top-full z-10 flex flex-col min-w-[12rem] p-1 rounded border shadow ${theme.border} ${theme.bg}`}>
                  <button role="menuitem" onClick={() => choose('upload')} className="text-left text-xs px-2 py-1 hover:text-blue-500">Upload new version</button>
                  {can.remove_docs && api.renameDocument && (
                    <button role="menuitem" onClick={() => { setNewName(doc.name); choose('rename'); }}
                      className="text-left text-xs px-2 py-2 hover:text-blue-500">Rename</button>
                  )}
                  {can.remove_docs && documents.length > 1 && (
                    <button role="menuitem" onClick={() => choose('merge')} className="text-left text-xs px-2 py-1 hover:text-blue-500">Mark as newer version of…</button>
                  )}
                </span>
              )}
            </span>
          )}
          {can.remove_docs && (
            <button onClick={() => setPanel('remove')} disabled={busy} aria-label={`Remove ${label} from ${project.name}`}
              className={`p-1.5 hover:text-red-500 disabled:opacity-50 ${theme.textSecondary}`}>
              <X size={16} />
            </button>
          )}
        </span>
      </div>

      {preview && <ProjectPreview key={JSON.stringify([project.id, doc.doc_id, doc.name, doc.version])} projectId={project.id} documents={documents} api={api} doc={doc} />}
      <DocTags theme={theme} doc={doc} canEdit={can.file_docs} helperOn={helperOn} busy={busy} activeTag={activeTag}
        onTag={onTag}
        onSave={(body) => run(() => api.setDescribed(project.id, doc.id, body), `Saved the tags of ${doc.name}.`)}
        onGenerate={() => run(() => api.describe(project.id, doc.id), `Writing tags for ${doc.name}.`)} />

      {panel === 'rename' && (
        <form className="flex flex-wrap items-center gap-2 text-sm" onSubmit={async (e) => {
          e.preventDefault();
          after(await run(() => api.renameDocument(project.id, doc.id, newName.trim(), doc.version), 'Document renamed.'));
        }}>
          <span className="w-full text-xs">Move or rename using a project path, for example modules/lesson.md</span>
          <input aria-label="New file name" className={`flex-1 min-w-0 rounded border p-2 ${theme.bg}`}
            maxLength={1024} required value={newName} onChange={(e) => setNewName(e.target.value)} />
          <button disabled={busy || !newName.trim()} className="underline py-2">Save name</button>
          <button type="button" onClick={close}>Cancel</button>
        </form>
      )}

      {panel === 'upload' && (
        <div className="flex flex-col gap-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <input ref={fileInput} type="file"  aria-label={`Choose a file for the new version of ${label}`}
              onChange={(e) => { setFile(e.target.files?.[0] || null); setFromLibrary(''); }} className="max-w-full text-xs" />
            {libraryChoices.length > 0 && (
              <SearchableSelect theme={theme} value={fromLibrary} aria-label="New version from my library"
                findLabel="Find a library version" disabled={busy}
                options={[{ value: '', label: '…or from my library' },
                  ...libraryChoices.map((m) => ({ value: m.doc_id, label: m.file_name }))]}
                onChange={(id) => { setFromLibrary(id); setFile(null); fileInput.current.value = ''; }}
                className={`max-w-full px-2 py-1 rounded border ${theme.border} ${theme.bg}`} />
            )}
          </div>
          <input type="text" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)}
            placeholder="What changed? (optional)" aria-label="What changed?"
            className={`w-full px-2 py-1 rounded border ${theme.border} ${theme.bg}`} />
          {fromLibrary && api.propose && (
            <div>Submitting for review lets maintainers compare the text and publish the file.{' '}
              <button className="underline py-2" disabled={busy} onClick={async () => after(await run(
                () => api.propose(project.id, doc.id, fromLibrary, note), 'Submitted for review.',
              ))}>Submit for review</button>
            </div>
          )}
          <span className="flex gap-2">
            <button disabled={busy || (!file && !fromLibrary)} onClick={upload}
              className="px-2 py-0.5 rounded bg-blue-500 text-white disabled:opacity-50">Upload</button>
            <button onClick={close} className="underline">Cancel</button>
          </span>
        </div>
      )}

      {panel === 'merge' && (
        <div className="flex flex-col gap-1 text-xs">
          <SearchableSelect theme={theme} value={mergeInto} onChange={setMergeInto}
            aria-label={`Mark ${label} as a newer version of`} findLabel="Find a document to replace"
            disabled={busy} className={`max-w-full px-2 py-1 rounded border ${theme.border} ${theme.bg}`}
            options={[{ value: '', label: 'Pick the document it replaces…' }, ...others.map((o) => ({
              value: o.id,
              label: [o.name, sameNames.get(o.id), `v${o.version}`, o.updated_by?.name].filter(Boolean).join(' · '),
            }))]} />
          {!target && <button onClick={close} className="self-start underline">Cancel</button>}
          {target && (
            <>
              <span className={theme.textSecondary}>
                {label} becomes v{target.version + doc.versions_count} of {target.name}{sameNames.has(target.id) && ` · ${sameNames.get(target.id)}`}, and the row will be called {doc.name}.
                {' '}This can&apos;t be undone; every file stays in the history.
              </span>
              <span className="flex gap-2">
                <button disabled={busy} className="underline text-red-500"
                  onClick={async () => after(await run(() => api.mergeDocuments(project.id, target.id, doc.id), `Merged ${doc.name} into ${target.name}.`))}>
                  Confirm merge
                </button>
                <button onClick={close} className="underline">Cancel</button>
              </span>
            </>
          )}
        </div>
      )}

      {panel === 'remove' && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className={theme.textSecondary}>
            {doc.versions_count > 1
              ? `Remove ${label} and its ${doc.versions_count} versions from ${project.name}?`
              : `Remove ${label} from ${project.name}?`}
            {' '}If nobody else has it in their library, it is deleted.
          </span>
          <button disabled={busy} className="underline text-red-500 disabled:opacity-50"
            onClick={async () => after(await run(() => api.removeDocument(project.id, doc.id), `Removed ${doc.name}.`))}>
            Confirm remove
          </button>
          <button onClick={close} className="underline">Cancel</button>
        </div>
      )}

      {open && (
        <VersionHistory theme={theme} api={api} project={project} doc={doc}
          busy={busy} run={run} onOpenDoc={onOpenDoc} />
      )}
    </div>
  );
}
