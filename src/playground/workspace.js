export const MAX_HELPERS = 8
const MAX_BYTES = 512 * 1024
const changed = 'A selected file changed or is unavailable. Refresh the project and select files again.'

const modulePath = /^(?:[A-Za-z_]\w*\/){0,12}[A-Za-z_]\w*\.py$/
const dataPath = /^(?:[\w-]+\/){0,12}[\w-]+(?:\.[\w-]+)*\.(?:json|csv|bin|raw)$/i

// Only a fixed sibling fixtures directory may be shared by starter and solution.
// The worker receives a separate mount flag, never a path containing "..".
export function helperChoices(entry, documents) {
  const folder = entry.name.slice(0, entry.name.lastIndexOf('/') + 1)
  const shared = /(?:^|\/)(starter|solution)\/$/.test(folder)
    ? folder.slice(0, folder.lastIndexOf('/', folder.length - 2) + 1) : null
  const choices = []
  const counts = new Map()
  for (const doc of documents) {
    if (doc.id === entry.id || !doc.id || !doc.doc_id) continue
    const fixture = shared !== null && doc.name.startsWith(shared + 'fixtures/')
    if (!fixture && !doc.name.startsWith(folder)) continue
    const path = doc.name.slice(fixture ? shared.length : folder.length)
    if (path.length > 240 || path === entryName(entry)) continue
    const data = dataPath.test(path)
    if (!data && (fixture || doc.state === 'attachment' || !modulePath.test(path))) continue
    const file = {id: doc.id, doc_id: doc.doc_id, version: doc.version, path, fixture, data}
    counts.set(displayPath(file), (counts.get(displayPath(file)) || 0) + 1)
    choices.push(file)
  }
  return choices.filter(file => counts.get(displayPath(file)) === 1)
}

export function displayPath(file) {
  return file.fixture ? '../' + file.path : file.path
}

export function entryName(entry) {
  const name = entry.name.split('/').at(-1)
  return /^[A-Za-z_]\w{0,200}\.py$/.test(name) ? name : 'playground.py'
}

export function matchesFile(a, b) {
  return a.id === b.id && a.doc_id === b.doc_id && a.version === b.version && a.path === b.path && a.fixture === b.fixture
}

export async function loadHelpers(api, projectId, entry, selected, signal) {
  if (!selected.length) return []
  if (selected.length > MAX_HELPERS || new Set(selected.map(displayPath)).size !== selected.length)
    throw new Error('Select up to eight distinct supporting files.')
  const docs = await api.documents(projectId, signal).catch(() => { throw new Error(changed) })
  const choices = helperChoices(entry, docs)
  if (!docs.some(doc => doc.name === entry.name && matchesFile(doc, entry)) ||
      !selected.every(file => choices.some(candidate => matchesFile(candidate, file)))) throw new Error(changed)

  let remaining = MAX_BYTES
  const files = []
  for (const file of selected) {
    signal.throwIfAborted()
    const blob = await api.readFile(file.doc_id, signal, remaining).catch(error => {
      if (error instanceof RangeError) throw new Error('Selected files exceed 512 KiB. Choose fewer or smaller files.')
      throw new Error(changed)
    })
    remaining -= blob.size
    if (remaining < 0) throw new Error('Selected files exceed 512 KiB. Choose fewer or smaller files.')
    files.push({path: file.path, ...(file.fixture && {fixture: true}), bytes: new Uint8Array(await blob.arrayBuffer())})
  }
  return files
}

export function downloadCopy(code, filename) {
  const link = document.createElement('a')
  link.href = URL.createObjectURL(new Blob([code], {type: 'text/plain'}))
  link.download = filename
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
