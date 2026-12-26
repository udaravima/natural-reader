import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

// Only these public files belong in the offline cache. Pin their exact bytes
// to the installed package so an old or damaged interpreter cannot run.
const files = {
  loader: 'pyodide.mjs',
  asm: 'pyodide.asm.mjs',
  wasm: 'pyodide.asm.wasm',
  stdlib: 'python_stdlib.zip',
  lock: 'pyodide-lock.json',
}
const hashes = Object.fromEntries(Object.entries(files).map(([key, name]) => {
  const bytes = readFileSync(new URL('node_modules/pyodide/' + name, import.meta.url))
  return [key, createHash('sha256').update(bytes).digest('base64')]
}))
export const pythonDefine = { __PYTHON_HASHES__: JSON.stringify(hashes) }
