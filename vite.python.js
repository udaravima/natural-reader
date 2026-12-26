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

// Keep upstream notices with the build that ships the editor and formatter.
// Resolve the installed dependency graph, including the worker-only WASM package.
export function playgroundNotices() {
  const packages = new Set(['codemirror', '@codemirror/lang-python', '@astral-sh/ruff-wasm-web'])
  const notices = []
  for (const name of packages) {
    const dir = new URL(`node_modules/${name}/`, import.meta.url)
    const metadata = JSON.parse(readFileSync(new URL('package.json', dir), 'utf8'))
    for (const child of Object.keys(metadata.dependencies ?? {})) packages.add(child)
    const license = readFileSync(new URL('LICENSE', dir), 'utf8')
    if (!license.trim()) throw new Error(`Missing license for ${name}`)
    notices.push(`${name} ${metadata.version}\n\n${license}`)
  }
  return notices.join('\n\n')
}

export function playgroundLicenses() {
  const fileName = 'playground-notices.txt'
  const source = playgroundNotices()
  return {
    name: 'playground-licenses',
    configureServer(server) {
      server.middlewares.use('/' + fileName, (_req, res) => {
        res.setHeader('Content-Type', 'text/plain; charset=utf-8')
        res.end(source)
      })
    },
    generateBundle() {
      this.emitFile({type: 'asset', fileName, source})
    },
  }
}
