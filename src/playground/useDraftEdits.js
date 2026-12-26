import { useCallback, useRef, useState } from 'react'

// Keep the editor callback stable. Replacing it on each save resets CodeMirror history.
export function useDraftEdits(store, entry) {
  const active = useRef(null)
  const [revision, setRevision] = useState(null)
  const [warning, setWarning] = useState('')
  const activate = useCallback((record, message = '') => {
    active.current = record
    setRevision(record?.revision ?? null)
    setWarning(message)
  }, [])
  const save = useCallback((previous, code, done) => {
    try {
      activate(store.write(entry, previous, code, done))
    } catch (error) {
      activate(null, error.message)
    }
  }, [store, entry, activate])
  const autosave = useCallback(code => {
    const saved = active.current
    if (!saved || saved.code === code) return
    if (store.snapshot()?.get(store.key(entry.id))?.revision !== saved.revision) {
      activate(null, 'Draft changed or cleared. Download this copy before leaving.')
    } else save(saved, code, false)
  }, [store, entry, save, activate])
  return {revision, warning, save, activate, autosave}
}
