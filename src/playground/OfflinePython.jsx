import { useEffect, useRef, useState } from 'react'
import { offlineStatus, removeRuntime, saveRuntime } from './runtime'

export default function OfflinePython({ busy, loadFailed }) {
  const [status, setStatus] = useState('checking')
  const [action, setAction] = useState(null)
  const [error, setError] = useState('')
  const work = useRef(null)
  useEffect(() => {
    let active = true
    async function refresh() {
      const next = await offlineStatus().catch(() => 'unavailable')
      if (active && !work.current) setStatus(next)
    }
    refresh()
    window.addEventListener('python-storage-change', refresh)
    return () => {
      active = false
      window.removeEventListener('python-storage-change', refresh)
    }
  }, [loadFailed])
  useEffect(() => () => work.current?.abort(), [])

  async function start(next) {
    const controller = new AbortController()
    work.current = controller
    setAction(next)
    setError('')
    try {
      if (next === 'save') await saveRuntime(controller.signal)
      else await removeRuntime()
    } catch {
      if (!controller.signal.aborted) setError(next === 'save'
        ? 'Could not save Python. Check your connection and available browser storage.'
        : 'Could not remove Python. Check browser storage permissions.')
    } finally {
      work.current = null
      setAction(null)
      window.dispatchEvent(new Event('python-storage-change'))
    }
  }
  return <div className="text-xs">
    <p role="status">{action === 'save' ? 'Saving Python…' : action === 'remove' ? 'Removing Python…' : {
      checking: 'Checking offline availability…',
      unavailable: 'Offline storage unavailable. Use HTTPS and allow browser storage.',
      empty: 'Save Python to run this open script offline. Extra files need a connection.',
      incomplete: 'Offline Python needs an update. Save again while connected.',
      ready: 'Python saved. Keep this tab open to run a single file offline. Extra files need a connection.',
    }[status]}</p>
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-x-4">
      {['empty', 'incomplete'].includes(status) && <button type="button" className="min-h-10 underline"
        disabled={busy || !!action} onClick={() => start('save')}>Save Python for offline use</button>}
      {['ready', 'incomplete'].includes(status) && <button type="button" className="min-h-10 underline"
        disabled={busy || !!action} onClick={() => start('remove')}>Remove offline Python</button>}
    </div>
  </div>
}
