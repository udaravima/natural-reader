// One bounded record per project document. Never fall back to an anonymous key.
const limit = 100000
const unavailable = 'Browser storage unavailable. Download your copy before leaving.'
const conflict = 'The saved draft changed. Saving paused. Download your edits or resume the saved draft.'
const prefix = (owner, project) => 'nr-python-v1:' + JSON.stringify([owner, project]) + ':'

export function currentDraft(record, file) {
  return record && record.doc === file.doc_id && record.version === file.version && record.name === file.name
}

function parse(raw) {
  if (raw === null) return null
  try {
    const item = JSON.parse(raw)
    if (typeof item.code === 'string' && item.code.length <= limit &&
        typeof item.done === 'boolean' && typeof item.revision === 'string' &&
        Number.isSafeInteger(item.saved)) return item
  } catch { /* Keep damaged records clearable without rendering their contents. */ }
  return {invalid: true}
}

export function projectDrafts(owner, project) {
  if (!owner || !project) return null
  const scope = prefix(owner, project)
  const key = id => scope + JSON.stringify(id)
  const listeners = new Set()
  let snapshot = new Map()
  function refresh() {
    try {
      const next = new Map()
      for (const name of Object.keys(localStorage)) {
        if (!name.startsWith(scope)) continue
        const item = parse(localStorage.getItem(name))
        if (item) next.set(name, item)
      }
      snapshot = next
    } catch {
      snapshot = null
    }
    listeners.forEach(notify => notify())
  }
  function changed(event) {
    if (!event.key || event.key.startsWith(scope)) refresh()
  }
  function subscribe(notify) {
    if (!listeners.size) {
      window.addEventListener('storage', changed)
      refresh()
    }
    listeners.add(notify)
    return () => {
      listeners.delete(notify)
      if (!listeners.size) window.removeEventListener('storage', changed)
    }
  }
  function write(file, previous, code, done = false) {
    if (code?.length > limit) throw new Error('Saving paused above 100,000 characters. Download your edits.')
    const name = key(file.id)
    try {
      const stored = parse(localStorage.getItem(name))
      if (stored?.revision !== previous?.revision || !!stored !== !!previous) {
        refresh()
        throw new Error(conflict)
      }
      const next = new Map(snapshot)
      if (code === null) {
        localStorage.removeItem(name)
        next.delete(name)
      } else {
        const record = {doc: file.doc_id, version: file.version, name: file.name,
          code, done, saved: Date.now(), revision: crypto.getRandomValues(new Uint32Array(4)).join('-')}
        localStorage.setItem(name, JSON.stringify(record))
        next.set(name, record)
      }
      snapshot = next
      listeners.forEach(notify => notify())
      return next.get(name)
    } catch (error) {
      if (error.message === conflict) throw error
      throw new Error(unavailable, {cause: error})
    }
  }
  function clear() {
    try {
      for (const name of Object.keys(localStorage)) {
        if (name.startsWith(scope)) localStorage.removeItem(name)
      }
    } catch (error) {
      throw new Error('Could not clear all drafts. Check browser storage permissions.', {cause: error})
    } finally {
      refresh()
    }
  }
  return {subscribe, snapshot: () => snapshot, key, write, clear}
}
