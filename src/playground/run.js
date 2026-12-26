import recorder from './recorder.py?raw'
import { readTrace } from './trace'
import { displayPath } from './workspace'
import { loadRuntime } from './runtime'
import bootstrap from './python.worker.js?raw'
import frameHtml from './frame.html?raw'

// Multiple project previews can be open. Bound interpreter startup and
// execution to one at a time per tab, including while files are loading.
let activeRun = null

export function runPython(code, update, filename, loadHelpers, testPath, tracing = false) {
  if (activeRun) {
    update({state: 'Another Python script is active. Stop it or wait for it to finish.', busy: false})
    return () => {}
  }
  const controller = new AbortController()
  const frame = document.createElement('iframe')
  frame.hidden = true
  frame.title = 'Isolated Python worker'
  frame.sandbox = 'allow-scripts'
  frame.referrerPolicy = 'no-referrer'
  const { port1, port2 } = new MessageChannel()
  let timer = setTimeout(() => finish('Python startup timed out'), 60000)
  activeRun = controller
  function dispose() {
    if (activeRun === controller) activeRun = null
    clearTimeout(timer)
    controller.abort()
    port1.close()
    frame.remove()
  }
  let binaries = []
  function finish(state, output = '', summary, loadFailed = false, raw) {
    if (controller.signal.aborted) return
    dispose()
    const replay = tracing && raw !== undefined ? {trace: readTrace(raw, code), binaries, step: 0} : {}
    binaries = []
    update({state, output, summary, busy: false, loadFailed, ...replay})
  }
  port1.onmessage = ({data}) => {
    if (data.state !== 'Running') return finish(data.state, data.output, data.summary, false, data.trace)
    clearTimeout(timer)
    timer = setTimeout(() => finish('Stopped after 10 seconds'), 10000)
    update({state: 'Running', busy: true})
  }
  async function start() {
    const helpers = await loadHelpers(controller.signal).catch(error => {
      finish(error.message)
    })
    if (controller.signal.aborted) return
    if (tracing) binaries = helpers.filter(file => /\.(raw|bin)$/i.test(file.path))
      .map(file => ({name: displayPath(file), bytes: file.bytes}))
    const assets = await loadRuntime(controller.signal)
    if (controller.signal.aborted) return
    frame.onload = () => {
      frame.onload = null
      if (controller.signal.aborted) return
      frame.contentWindow.postMessage({bootstrap, code, filename, helpers, assets, testPath, recorder: tracing ? recorder : null}, '*', [port2, ...Object.values(assets)])
    }
    frame.srcdoc = frameHtml
    document.body.append(frame)
  }
  start().catch(() => finish('Could not load Python. Reconnect and retry or save Python for offline use.', '', undefined, true))
  return dispose
}
