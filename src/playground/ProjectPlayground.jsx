import { duplicateFileLabels } from '../lib/projectFileLabels'
import { ProjectProgress } from './DraftControls'
import { projectDrafts } from './drafts'
import { useEffect, useMemo, useState } from 'react'
import ProjectPreview from '../components/projects/ProjectPreview'
import ScratchPlayground from './ScratchPlayground'

export default function ProjectPlayground({ api, projectId, owner, theme, compact = false }) {
  const drafts = useMemo(() => projectDrafts(owner, projectId), [owner, projectId])
  const [documents, setDocuments] = useState(null)
  const [selected, setSelected] = useState('')
  const [opened, setOpened] = useState([''])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    api.documents(projectId, controller.signal).then(rows => {
      if (!controller.signal.aborted) setDocuments(rows)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [api, projectId])
  if (failed) return <p role="alert">Could not load Python files. Reopen the project to retry.</p>
  if (!documents) return <p role="status">Loading Python files…</p>
  const files = documents.filter(row => row.state !== 'attachment' && /\.py$/i.test(row.name))
  const duplicates = duplicateFileLabels(files)
  const label = file => duplicates.has(file.id)
    ? `${file.name} · ${duplicates.get(file.id)} · v${file.version}` : file.name
  const openNames = opened.map(id => files.find(file => file.id === id)?.name.split('/').at(-1) ?? 'playground.py')
  function select(id) {
    if (!opened.includes(id)) setOpened([...opened, id])
    setSelected(id)
  }
  function close(id) {
    if (!window.confirm('Close this script? Unsaved edits will be lost.')) return
    setOpened(opened.filter(key => key !== id))
    if (selected === id) setSelected('')
  }
  return <section className="min-w-0 space-y-2" data-own-keys>
    {!compact && <h2 className="font-semibold text-lg">Python playground</h2>}
    {compact ? <p className="text-xs">Save or download edits before leaving this lesson. Helpers use project originals.</p>
      : <p className="text-sm">Save or download edits before closing a script or leaving the playground.
      Imported helpers use the project originals. Stop a run before running another script.</p>}
    {drafts && <ProjectProgress store={drafts} files={files} select={select} label={label} />}
    <div className={compact ? 'grid gap-3' : 'grid gap-3 lg:grid-cols-[13rem_minmax(0,1fr)]'}>
      <aside className="min-w-0">
        <label className={compact ? 'grid gap-1 text-sm' : 'grid gap-1 text-sm lg:sr-only lg:focus-within:not-sr-only'}>Python script
          <select className={`w-full min-w-0 rounded-lg border p-2 ${theme.bgSecondary} ${theme.border}`}
            value={selected} onChange={event => select(event.target.value)}>
            <option value="">New temporary script</option>
            {files.map(file => <option key={file.id} value={file.id}>{label(file)}</option>)}
          </select>
        </label>
        {!compact && <div className="hidden lg:block">
          <h3 className="py-2 font-semibold">Project files</h3>
          <div className="max-h-[65dvh] overflow-auto">
            {files.map(file => <button type="button" key={file.id} aria-pressed={selected === file.id}
              className={`block w-full break-all rounded p-2 text-left text-sm ${selected === file.id ? theme.bgTertiary : theme.hover}`}
              onClick={() => select(file.id)}>{label(file)}</button>)}
          </div>
        </div>}
        {!files.length && <p>Add a .py file in Documents or try the example.</p>}
      </aside>
      <div className="min-w-0">
        <div className="flex flex-wrap gap-1 text-sm" role="group" aria-label="Open scripts">
          {opened.map((id, index) => {
            const name = id ? label(files.find(file => file.id === id)) : 'playground.py'
            const short = openNames[index]
            const unique = openNames.indexOf(short) === openNames.lastIndexOf(short)
            return <div key={id} className={`flex min-w-0 rounded-t border-b-2 ${selected === id ? theme.bgSecondary + ' border-blue-500' : 'border-transparent'}`}>
              <button type="button" aria-pressed={selected === id} className="min-h-10 break-all px-2"
                title={name} onClick={() => select(id)}>{compact && unique ? short : name}</button>
              {id && <button type="button" className="min-w-10" aria-label={'Close ' + name}
                onClick={() => close(id)}>×</button>}
            </div>
          })}
        </div>
        {opened.map(id => <div key={id} hidden={selected !== id}>
          {id ? <ProjectPreview editorOnly drafts={drafts} compact={compact} workspace={theme} api={api}
            doc={files.find(file => file.id === id)} projectId={projectId} documents={documents} />
            : <ScratchPlayground workspace={theme} />}
        </div>)}
      </div>
    </div>
  </section>
}
