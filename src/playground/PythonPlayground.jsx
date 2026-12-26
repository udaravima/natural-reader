import ErrorReview from './ErrorReview'
import { useEffect, useRef, useState } from 'react'
import { runPython } from './run'

export default function PythonPlayground({ source }) {
  const [open, setOpen] = useState(false)
  const [code, setCode] = useState(source)
  const [result, setResult] = useState({})
  const dispose = useRef(null)
  useEffect(() => () => dispose.current?.(), [])
  function stop() {
    dispose.current?.()
    setResult({state: 'Stopped'})
  }
  function run() {
    setResult({state: 'Loading Python…', busy: true})
    dispose.current = runPython(code, setResult)
  }
  return <section className="my-2 text-sm">
    <button type="button" className="underline min-h-10" aria-expanded={open}
      onClick={() => { if (result.busy) stop(); setOpen(!open) }}>
      {open ? 'Close playground' : 'Open Python playground'}
    </button>
    {open && <div className="space-y-2 rounded-lg border border-current/20 p-3">
      <p>Run a temporary copy on this device. Only run code you trust. Large programs can freeze this tab.</p>
      <p className="text-xs">Python · Single file · 10 seconds per run · First run loads about 13 MB</p>
      <textarea aria-label="Python working copy" spellCheck={false} autoCapitalize="off"
        className="w-full rounded bg-black/10 p-2 font-mono text-sm" rows={12}
        value={code} readOnly={result.busy} onChange={e => { setCode(e.target.value); setResult({}) }} />
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
          disabled={result.busy || !code.trim() || code.length > 100000} onClick={run}>Run Python</button>
        {result.busy && <button type="button" onClick={stop}>Stop</button>}
        <button type="button" onClick={() => { stop(); setCode(source); setResult({}) }}>Reset copy</button>
        <span role="status">{code.length > 100000 ? 'Limit of 100,000 characters' : result.state}</span>
      </div>
      {result.output && <pre aria-label="Python output" className="max-h-64 overflow-auto rounded bg-black/10 p-2 text-xs">{result.output}{result.output.length === 65536 && '\n[Output limit reached]'}</pre>}
      {result.summary && <ErrorReview summary={result.summary} />}
    </div>}
  </section>
}
