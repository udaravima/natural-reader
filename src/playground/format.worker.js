import init, { Workspace, PositionEncoding } from '@astral-sh/ruff-wasm-web'

self.onmessage = async ({ data }) => {
  try {
    await init()
  } catch {
    self.postMessage(false)
    return
  }
  const formatter = new Workspace({}, PositionEncoding.Utf16)
  try {
    self.postMessage(formatter.format(data))
  } catch {
    self.postMessage(null)
  } finally {
    formatter.free()
  }
}
