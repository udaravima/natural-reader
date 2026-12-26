import { useState, useSyncExternalStore } from 'react'
import { downloadCopy } from './workspace'
import { currentDraft } from './drafts'

export function DraftControls({ store, entry, code, source, busy, resume, edits }) {
  const records = useSyncExternalStore(store.subscribe, store.snapshot)
  const saved = records?.get(store.key(entry.id))
  const current = currentDraft(saved, entry)
  const saving = current && saved.revision === edits.revision
  const button = 'min-h-10 underline disabled:opacity-50'
  if (!records) return <p role="status">Draft storage unavailable. Download your copy before leaving.</p>
  return <div className="flex flex-wrap items-center gap-x-3 text-xs">
    {!saved ? <>
      <button type="button" className={button} disabled={busy || code.length > 100000}
        onClick={() => edits.save(null, code, false)}>Save and autosave draft</button>
      <span>Stores code on this browser after sign-out. Use a private device.</span>
    </> : <>
      <span>{saved.invalid ? 'Unreadable draft' : !current ? 'Draft from another version' :
        saving ? 'Autosaving on this device' : 'Saved draft'}{current && saved.done && ' · Complete'}
        {current && ' · ' + new Date(saved.saved).toLocaleString()}</span>
      {!current && !saved.invalid && <button type="button" className={button}
        onClick={() => downloadCopy(saved.code, 'previous-draft.txt')}>Download previous draft</button>}
      {saving && <button type="button" className={button}
        onClick={() => edits.activate(null)}>Pause autosave</button>}
      {current && !saving && <button type="button" className={button} disabled={busy} onClick={() => {
        if (code !== source && code !== saved.code && !window.confirm('Replace current edits with the saved draft?')) return
        edits.activate(saved)
        resume(saved.code)
      }}>Resume draft</button>}
      {saving && <button type="button" className={button} disabled={busy}
        onClick={() => edits.save(saved, code, !saved.done)}>{saved.done ? 'Mark in progress' : 'Mark complete'}</button>}
      <button type="button" className={button} onClick={() => {
        if (window.confirm('Delete this saved draft and progress? The open editor will keep its text.')) {
          edits.save(saved, null)
        }
      }}>Clear draft</button>
    </>}
    {edits.warning && <span role="alert">{edits.warning}</span>}
  </div>
}

export function ProjectProgress({store, files, select, label}) {
  const records = useSyncExternalStore(store.subscribe, store.snapshot)
  const [error, setError] = useState('')
  if (!records?.size && !error) return null
  const saved = files.filter(file => currentDraft(records?.get(store.key(file.id)), file))
  const done = saved.filter(file => records.get(store.key(file.id)).done)
  return <details className="text-sm">
    <summary className="cursor-pointer py-2">My progress · {saved.length} saved · {done.length} complete</summary>
    {saved.map(file => <button type="button" className="block min-h-10 break-all text-left underline"
      key={file.id} onClick={() => select(file.id)}>{label(file)} · {done.includes(file) ? 'Complete' : 'In progress'}</button>)}
    {records?.size > saved.length && <p>Some drafts are unavailable or belong to older versions.</p>}
    <button type="button" className="min-h-10 underline" onClick={() => {
      if (!window.confirm('Clear all your saved drafts and progress for this project on this device, including older versions?')) return
      try { store.clear(); setError('') } catch (e) { setError(e.message) }
    }}>Clear project drafts and progress</button>
    {error && <p role="alert">{error}</p>}
  </details>
}
