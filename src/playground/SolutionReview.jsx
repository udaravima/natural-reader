import { useEffect, useRef, useState } from 'react'
import { readSolution } from './lab'

export default function SolutionReview({ api, projectId, entry, solution, code }) {
  const [text, setText] = useState(null)
  const [status, setStatus] = useState('')
  const request = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  async function reveal() {
    const controller = new AbortController()
    request.current = controller
    setStatus('Loading solution…')
    try {
      const source = await readSolution(api, projectId, entry, solution, controller.signal)
      if (!controller.signal.aborted) {
        setText(source)
        setStatus('')
      }
    } catch (error) {
      if (!controller.signal.aborted) setStatus(error instanceof RangeError
        ? 'This solution exceeds the 100,000 byte comparison limit.'
        : 'Solution unavailable. Reopen the project and check your access.')
    } finally {
      request.current = null
    }
  }

  return <div>
    {text === null
      ? <button type="button" className="min-h-10 underline" disabled={status === 'Loading solution…'}
          onClick={reveal}>Reveal solution for comparison</button>
      : <>
        <button type="button" className="min-h-10 underline" onClick={() => setText(null)}>Hide solution</button>
        <div className="grid gap-2 @container">
          <div className="grid gap-2 @min-[42rem]:grid-cols-2">
            {[['Working copy', code], ['Solution', text]].map(([title, source]) =>
              <div key={title} className="min-w-0">
                <h4 className="font-semibold">{title}</h4>
                <pre className="max-h-72 overflow-auto rounded border border-current/20 p-2 text-xs">{source}</pre>
              </div>)}
          </div>
        </div>
      </>}
    {status && <p role="status">{status}</p>}
  </div>
}
