export const MAX_HELPERS = 8
const MAX_BYTES = 512 * 1024
const changed = 'A selected file changed or is unavailable. Refresh the project and select files again.'

// Paths are relative to the script's folder. Accept only Python module names,
// never an absolute path, a traversal segment or a platform separator.
export function helperChoices(entry, documents) {
  const folder = entry.name.slice(0, entry.name.lastIndexOf('/') + 1)
  const choices = []
  const counts = new Map()
  for (const doc of documents) {
    if (doc.id === entry.id || !doc.id || !doc.doc_id || doc.state === 'attachment' ||
        !doc.name.startsWith(folder)) continue
    const path = doc.name.slice(folder.length)
    if (path.length > 240 || !/^(?:[A-Za-z_]\w*\/){0,12}[A-Za-z_]\w*\.py$/.test(path) ||
        path === entryName(entry)) continue
    counts.set(path, (counts.get(path) || 0) + 1)
    choices.push({id: doc.id, doc_id: doc.doc_id, version: doc.version, path})
  }
  return choices.filter(file => counts.get(file.path) === 1)
}

export function entryName(entry) {
  const name = entry.name.split('/').at(-1)
  return /^[A-Za-z_]\w{0,200}\.py$/.test(name) ? name : 'playground.py'
}

export function matchesFile(a, b) {
  return a.id === b.id && a.doc_id === b.doc_id && a.version === b.version && a.path === b.path
}

export async function loadHelpers(api, projectId, entry, selected, signal) {
  if (!selected.length) return []
  if (selected.length > MAX_HELPERS || new Set(selected.map(file => file.path)).size !== selected.length)
    throw new Error('Select up to eight distinct Python files.')
  const docs = await api.documents(projectId, signal).catch(() => { throw new Error(changed) })
  const choices = helperChoices(entry, docs)
  if (!docs.some(doc => doc.name === entry.name && matchesFile(doc, entry)) ||
      !selected.every(file => choices.some(candidate => matchesFile(candidate, file)))) throw new Error(changed)

  let remaining = MAX_BYTES
  const files = []
  for (const file of selected) {
    signal.throwIfAborted()
    const blob = await api.readFile(file.doc_id, signal).catch(() => { throw new Error(changed) })
    remaining -= blob.size
    if (remaining < 0) throw new Error('Selected files exceed 512 KiB. Choose fewer or smaller files.')
    files.push({path: file.path, bytes: new Uint8Array(await blob.arrayBuffer())})
  }
  return files
}
