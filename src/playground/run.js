import loader from 'pyodide/pyodide.mjs?url'
import asm from 'pyodide/pyodide.asm.mjs?url'
import wasm from 'pyodide/pyodide.asm.wasm?url'
import stdlib from 'pyodide/python_stdlib.zip?url'
import lock from 'pyodide/pyodide-lock.json?url'
import bootstrap from './python.worker.js?raw'
import frameHtml from './frame.html?raw'

export function runPython(code, update, filename, loadHelpers) {
  const controller = new AbortController()
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.title = 'Isolated Python worker'
  frame.sandbox = 'allow-scripts'
  frame.referrerPolicy = 'no-referrer'
  const { port1, port2 } = new MessageChannel()
  let timer = setTimeout(() => finish('Python startup timed out'), 60000)
  function dispose() {
    clearTimeout(timer)
    controller.abort()
    port1.close()
    frame.remove()
  }
  function finish(state, output = '', summary) {
    if (controller.signal.aborted) return
    dispose()
    update({state, output, summary, busy: false})
  }
  port1.onmessage = ({data}) => {
    if (data.state !== 'Running') return finish(data.state, data.output, data.summary)
    clearTimeout(timer)
    timer = setTimeout(() => finish('Stopped after 10 seconds'), 10000)
    update({state: 'Running', busy: true})
  }
  async function start() {
    const helpers = await loadHelpers(controller.signal).catch(error => {
      finish(error.message)
    })
    if (controller.signal.aborted) return
    const files = Object.entries({loader, asm, wasm, stdlib, lock})
    const entries = await Promise.all(files.map(async ([key, url]) => {
      const response = await fetch(url, {signal: controller.signal, credentials: 'omit', mode: 'same-origin'})
      if (!response.ok) throw new Error()
      return [key, await response.arrayBuffer()]
    }))
    if (controller.signal.aborted) return
    const assets = Object.fromEntries(entries)
    frame.onload = () => {
      frame.onload = null
      if (controller.signal.aborted) return
      frame.contentWindow.postMessage({bootstrap, code, filename, helpers, assets}, '*', [port2, ...Object.values(assets)])
    }
    frame.srcdoc = frameHtml
    document.body.append(frame)
  }
  start().catch(() => finish('Could not load Python. Check your connection and retry.'))
  return dispose
}
