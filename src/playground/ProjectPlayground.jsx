import { duplicateFileLabels } from '../lib/projectFileLabels'
import { useEffect, useState } from 'react'
import ProjectPreview from '../components/projects/ProjectPreview'
import ScratchPlayground from './ScratchPlayground'

export default function ProjectPlayground({ api, projectId, theme }) {
  const [files, setFiles] = useState(null)
  const [selected, setSelected] = useState('')
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    api.documents(projectId, controller.signal).then(rows => {
      if (!controller.signal.aborted) setFiles(rows.filter(row =>
        row.state !== 'attachment' && /\.py$/i.test(row.name)))
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [api, projectId])
  if (failed) return <p role="alert">Could not load Python files. Reopen the project to retry.</p>
  if (!files) return <p role="status">Loading Python files…</p>
  const duplicates = duplicateFileLabels(files)
  const doc = files.find(file => file.id === selected)
  return <section className="min-w-0 space-y-2" data-own-keys>
    <h2 className="font-semibold text-lg">Python playground</h2>
    {files.length ? <div className="grid gap-1 text-sm">
      <label className="grid gap-1">Python script
        <select className={`w-full min-w-0 rounded-lg border p-2 ${theme.bgSecondary} ${theme.border}`}
          value={selected} onChange={event => setSelected(event.target.value)}>
          <option value="">New temporary script</option>
          {files.map(file => <option key={file.id} value={file.id}>
            {duplicates.has(file.id) ? `${file.name} · ${duplicates.get(file.id)} · v${file.version}` : file.name}
          </option>)}
        </select>
      </label>
      <span className="text-xs">Switching scripts discards edits. Select a file to open its working copy.</span>
    </div> : <p>No Python files here yet. Add a .py file in Documents or try a temporary script.</p>}
    {doc ? <ProjectPreview key={doc.id} editorOnly api={api} doc={doc} projectId={projectId} documents={files} />
      : <ScratchPlayground />}
  </section>
}
