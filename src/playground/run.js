import { loadRuntime } from './runtime'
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
  function finish(state, output = '', summary, loadFailed = false) {
    if (controller.signal.aborted) return
    dispose()
    update({state, output, summary, busy: false, loadFailed})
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
    const assets = await loadRuntime(controller.signal)
    if (controller.signal.aborted) return
    frame.onload = () => {
      frame.onload = null
      if (controller.signal.aborted) return
      frame.contentWindow.postMessage({bootstrap, code, filename, helpers, assets}, '*', [port2, ...Object.values(assets)])
    }
    frame.srcdoc = frameHtml
    document.body.append(frame)
  }
  start().catch(() => finish('Could not load Python. Reconnect and retry or save Python for offline use.', '', undefined, true))
  return dispose
}
