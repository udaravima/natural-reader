import { useDraftEdits } from './useDraftEdits'
import { DraftControls } from './DraftControls'
import TracePanel from './TracePanel'
import SolutionReview from './SolutionReview'
import { labHint, labTests, pairedSolution } from './lab'
import OfflinePython from './OfflinePython'
import ErrorReview from './ErrorReview'
import { displayPath, downloadCopy, entryName, helperChoices, loadHelpers, matchesFile, MAX_HELPERS } from './workspace'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { runPython } from './run'

const CodeEditor = lazy(() => import('./CodeEditor'))

export default function PythonPlayground({ source, api, entry, projectId, documents, embedded = false, workspace, compact, drafts }) {
  const [open, setOpen] = useState(embedded)
  const [code, setCode] = useState(source)
  const [result, setResult] = useState({})
  const [selected, setSelected] = useState([])
  const edits = useDraftEdits(drafts, entry)
  const {autosave} = edits
  const edit = useCallback(value => { setCode(value); setResult({}); autosave(value) }, [autosave])
  const choices = useMemo(() => open && projectId ? helperChoices(entry, documents ?? []) : [],
    [open, entry, projectId, documents])
  const stale = selected.some(file => !choices.some(candidate => matchesFile(candidate, file)))
  const dispose = useRef(null)
  useEffect(() => () => dispose.current?.(), [])
  function stop() {
    dispose.current?.()
    setResult({state: 'Stopped'})
  }
  const tests = workspace && projectId ? labTests(entry, selected) : []
  const solution = workspace && projectId && pairedSolution(entry, documents ?? [])
  const blocked = result.busy || stale || !code.trim() || code.length > 100000
  function run(testPath, tracing = false) {
    setResult({state: 'Loading Python…', busy: true})
    dispose.current = runPython(code, update => setResult({...update, testPath}), entryName(entry),
      signal => loadHelpers(api, projectId, entry, selected, signal), testPath, tracing)
  }
  const supportFiles = (choices.length > 0 || selected.length > 0) && <fieldset disabled={result.busy}
        className="min-w-0 rounded border border-current/20 p-2">
        <legend className="px-1">{compact ? 'Select files' : `Include project files (${selected.length}/${MAX_HELPERS})`}</legend>
        <p className="text-xs">Select trusted Python modules or data. Imports can run code. The script can read every selected file.
          Up to 512 KiB combined. Files are fetched when you run.
          {workspace && ' Select a test script from this folder to run it against your working copy.'}</p>
        <div className="max-h-44 overflow-auto">
          {choices.map(file => {
            const checked = selected.some(item => matchesFile(item, file))
            return <label key={file.id} className="flex min-h-10 cursor-pointer items-center gap-2 break-all">
              <input type="checkbox" checked={checked} disabled={!checked && selected.length >= MAX_HELPERS}
                onChange={() => {
                  setResult({})
                  setSelected(checked ? selected.filter(item => !matchesFile(item, file)) : [...selected, file])
                }} />
              <span>{displayPath(file)}</span>
              <span className="ml-auto text-xs">{file.data ? 'Data' : 'Python'}</span>
            </label>
          })}
        </div>
        {selected.length > 0 && <p className="break-all text-xs">
          Selected for this run — {selected.map(displayPath).join(', ')}
        </p>}
        {stale && <p role="alert">A selected file changed. Clear the selection before running.</p>}
        {selected.length > 0 && <button type="button" className="min-h-10 underline"
          onClick={() => { setSelected([]); setResult({}) }}>Clear selection</button>}
      </fieldset>
  const runtimeInfo = <>
      <p className="text-xs">Python · 10 seconds after startup · Runtime about 13 MB ·{' '}
        <a href="/python-notices.txt" className="underline" target="_blank" rel="noopener noreferrer">Runtime licenses (new tab)</a>
        {workspace && <> · <a href="/playground-notices.txt" className="underline" target="_blank" rel="noopener noreferrer">Editor and formatter licenses (new tab)</a></>}
      </p>
      <OfflinePython busy={result.busy} loadFailed={!!result.loadFailed} />
  </>
  return <section className="my-2 min-w-0 text-sm" data-own-keys>
    {!embedded && <button type="button" className="underline min-h-10" aria-expanded={open}
      onClick={() => { if (result.busy) stop(); setOpen(!open) }}>
      {open ? 'Close playground' : 'Open Python playground'}
    </button>}
    {open && <div className="space-y-2 rounded-lg border border-current/20 p-3">
      <p>Run a temporary copy on this device. Only run code you trust. Large programs can freeze this tab. {workspace && 'The 10-second run timer starts after Python loads.'}</p>
      {drafts && <DraftControls store={drafts} edits={edits} entry={entry} code={code} source={source}
        busy={result.busy} resume={value => { setSelected([]); setResult({}); setCode(value) }} />}
      {workspace ? <details>
        <summary className="cursor-pointer py-2 text-xs">Offline settings and licenses</summary>
        {runtimeInfo}
      </details> : runtimeInfo}
      {supportFiles && (compact ? <details>
        <summary className="cursor-pointer py-2">Include project files and tests ({selected.length}/{MAX_HELPERS})</summary>
        {supportFiles}
      </details> : supportFiles)}
      {compact && stale && <p role="alert">A selected file changed. Review project files before running.</p>}
      {workspace ? <Suspense fallback={<p role="status">Loading editor…</p>}>
        <CodeEditor code={code} onEdit={edit} busy={!!result.busy} traceLine={result.trace?.events[result.step]?.line} summary={result.summary} theme={workspace} />
      </Suspense> : <textarea aria-label="Python working copy" spellCheck={false} autoCapitalize="off"
        className="w-full rounded bg-black/10 p-2 font-mono text-sm" rows={12}
        value={code} readOnly={result.busy} onChange={e => { setCode(e.target.value); setResult({}) }} />}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="rounded bg-blue-700 px-4 py-2 text-white disabled:opacity-50"
          disabled={blocked} onClick={() => run()}>Run Python</button>
        {workspace && <button type="button" className="min-h-10 underline disabled:opacity-50"
          disabled={blocked} onClick={() => run(undefined, true)}>Run with trace</button>}
        {tests.map(file => <button type="button" className="min-h-10 underline disabled:opacity-50"
          key={file.id} disabled={blocked} onClick={() => run(file.path)}>Run tests · {file.path}</button>)}
        {result.busy && <button type="button" onClick={stop}>Stop</button>}
        <button type="button" onClick={() => {
          if (drafts && code !== source && !window.confirm('Reset to the project original? Autosave will update an active draft.')) return
          stop(); setSelected([]); edit(source)
        }}>Reset copy</button>
        {workspace && <button type="button" onClick={() => downloadCopy(code, entryName(entry))}>Download copy</button>}
        <span role="status">{code.length > 100000 ? 'Limit of 100,000 characters' : result.state}</span>
      </div>
      {workspace && result.binaries && <TracePanel result={result}
        move={step => setResult(previous => ({...previous, step}))}
        clear={() => setResult(({state, output, summary}) => ({state, output, summary}))} />}
      {workspace && <h3 className="border-t border-current/20 pt-2 font-semibold">Output{result.testPath && ' · ' + result.testPath}</h3>}
      {result.output && <pre aria-label="Python output" className="max-h-64 overflow-auto rounded bg-black/10 p-2 text-xs">{result.output}{result.output.length === 65536 && '\n[Output limit reached]'}</pre>}
      {workspace && <details key={result.summary ?? 'general'}>
        <summary className="cursor-pointer py-2">Give me a hint</summary>
        <p>{labHint(result.summary)}</p>
      </details>}
      {solution && <SolutionReview key={JSON.stringify([solution.id, solution.doc_id, solution.version])}
        {...{api, projectId, entry, solution, code}} />}
      {result.summary && <ErrorReview summary={result.summary} />}
    </div>}
  </section>
}
