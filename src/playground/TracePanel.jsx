import { useState } from 'react'
import { hex } from './trace'

const button = 'min-h-10 rounded px-2 underline disabled:no-underline disabled:opacity-50'

function BinaryView({files}) {
  const [index, setIndex] = useState(0)
  const [offset, setOffset] = useState(0)
  const {bytes} = files[index]
  const start = offset - offset % 64
  const value = bytes[offset]
  return <details className="border-t border-current/20">
    <summary className="cursor-pointer py-3 font-semibold">Inspect binary data</summary>
    <label className="grid gap-1">Selected file
      <select className="min-h-10 w-full rounded border border-current/30 bg-transparent px-2"
        value={index} onChange={e => { setIndex(Number(e.target.value)); setOffset(0) }}>
        {files.map((file, i) => <option key={file.name} value={i}>{file.name}</option>)}
      </select>
    </label>
    {bytes.length === 0 ? <p>Empty file</p> : <>
      <form key={index} className="flex flex-wrap items-center gap-2" onSubmit={e => {
        e.preventDefault()
        const field = e.currentTarget.elements.namedItem('offset')
        if (field.validity.valid) setOffset(field.valueAsNumber)
      }}>
        <label>Byte offset <input type="number" name="offset" required min={0} max={bytes.length - 1}
          className="w-24 rounded border border-current/30 bg-transparent p-1" /></label>
        <button type="submit" className={button}>Jump to byte</button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" className={button} disabled={!start} onClick={() => setOffset(start - 64)}>Previous bytes</button>
        <span>{start}–{Math.min(start + 63, bytes.length - 1)} of {bytes.length} bytes</span>
        <button type="button" className={button} disabled={start + 64 >= bytes.length}
          onClick={() => setOffset(start + 64)}>Next bytes</button>
      </div>
      <div className="overflow-x-auto">
        {Array.from({length: Math.ceil(Math.min(bytes.length - start, 64) / 8)}, (_, row) => {
          const at = start + row * 8
          const chunk = Array.from(bytes.subarray(at, at + 8))
          return <div key={at} className="flex items-center font-mono text-xs">
            <span className="mr-2">{hex(at, 6)}</span>
            {chunk.map((byte, i) => <button type="button" key={i} aria-label={`Byte ${at + i} hex ${hex(byte)}`}
              aria-pressed={at + i === offset} onClick={() => setOffset(at + i)}
              className={`h-9 w-9 shrink-0 rounded ${at + i === offset ? 'bg-blue-700 text-white' : 'hover:bg-current/10'}`}>{hex(byte)}</button>)}
            <span className="ml-3 whitespace-pre">{chunk.map(n => n >= 32 && n <= 126 ? String.fromCharCode(n) : '.').join('')}</span>
          </div>
        })}
      </div>
      <p className="break-words py-2 font-mono text-xs" role="status">Byte {offset} · 0x{hex(value)} · {value} · {value.toString(2).padStart(8, '0')}</p>
    </>}
  </details>
}

function Replay({trace, step, move}) {
  const {events, truncated} = trace
  const current = events[step]
  const previous = events[step - 1]
  const before = new Map(previous?.scope === current.scope ? previous.variables : [])
  const visits = events.flatMap((item, i) => item.line === current.line && item.event === 'line' ? [i] : [])
  const last = events.length - 1
  return <>
    {truncated && <p role="status">Recording limit reached. Later steps are omitted.</p>}
    <div className="flex flex-wrap items-center gap-1">
      <button type="button" className={button} disabled={!step} onClick={() => move(step - 1)}>Previous step</button>
      <input type="range" aria-label="Recorded step" min={0} max={last} value={step}
        className="min-w-20 flex-1" onChange={e => move(Number(e.target.value))} />
      <button type="button" className={button} disabled={step === last} onClick={() => move(step + 1)}>Next step</button>
    </div>
    <div aria-live="polite" className="space-y-2">
      <p className="break-all">Step {step + 1} of {events.length} · {current.scope} · {current.event === 'line' ? 'Before' : current.event === 'exception' ? 'Exception at' : 'Leaving'} line {current.line}</p>
      <pre className="overflow-auto rounded bg-current/5 p-2 text-xs">{current.source}</pre>
    </div>
    {visits.length > 1 && <div className="space-y-1">
      <p>Line {current.line} · visit {current.visit} of {visits.length}</p>
      <div className="relative flex h-5 items-center overflow-hidden rounded bg-current/10" aria-hidden="true">
        {visits.map(i => <span key={i} className="absolute h-full w-1 bg-blue-500"
          style={{left: `calc(${i / last * 100}% - ${i / last * 4}px)`}} />)}
        <span className="absolute h-full w-1 bg-current" style={{left: `calc(${step / last * 100}% - ${step / last * 4}px)`}} />
      </div>
      <button type="button" className={button} disabled={step <= visits[0]}
        onClick={() => move(visits.findLast(i => i < step))}>Previous visit</button>
      <button type="button" className={button} disabled={step >= visits.at(-1)}
        onClick={() => move(visits.find(i => i > step))}>Next visit</button>
    </div>}
    <h4 className="font-semibold">Local variables</h4>
    {current.variables.length ? <dl className="font-mono text-xs">
      {current.variables.map(([name, value], index) => {
        const changed = before.has(name) && before.get(name) !== value
        return <div key={index} className="grid grid-cols-[minmax(0,1fr)_minmax(0,2fr)] gap-2 border-t border-current/15 py-1.5">
          <dt className="break-all">{name}</dt>
          <dd className="break-all">{changed && <span className="opacity-75">{before.get(name)} → </span>}{value}</dd>
        </div>
      })}
    </dl> : <p>No variables to display at this step.</p>}
  </>
}

export default function TracePanel({result, move, clear}) {
  return <section className="min-w-0 space-y-2 border-t border-current/20" aria-label="Execution replay">
    <div className="flex items-center justify-between">
      <h3 className="font-semibold">Execution replay</h3>
      <button type="button" className={button} onClick={clear}>Clear trace</button>
    </div>
    {result.trace?.events.length
      ? <Replay trace={result.trace} step={result.step} move={move} />
      : <p>No steps recorded. Check the output below.</p>}
    {result.binaries.length > 0 && <BinaryView files={result.binaries} />}
  </section>
}
