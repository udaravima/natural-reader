// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { playgroundLicenses } from './vite.python.js'

const read = path => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('playground distributions', () => {
  it('ships the installed editor, parser and formatter licenses', () => {
    const plugin = playgroundLicenses()
    let asset
    plugin.generateBundle.call({ emitFile: file => { asset = file } })
    expect(asset.fileName).toBe('playground-notices.txt')
    for (const name of ['codemirror', '@codemirror/view', '@lezer/python', '@astral-sh/ruff-wasm-web']) {
      const dir = 'node_modules/' + name
      const {version} = JSON.parse(read(dir + '/package.json'))
      expect(asset.source).toContain(name + ' ' + version + '\n\n' + read(dir + '/LICENSE'))
    }
  })

  it('keeps the runtime notice aligned with the installed interpreter', () => {
    const notice = read('public/python-notices.txt')
    const {version} = JSON.parse(read('node_modules/pyodide/package.json'))
    const {info} = JSON.parse(read('node_modules/pyodide/pyodide-lock.json'))
    expect(notice).toContain('Pyodide ' + version)
    expect(notice).toContain('Python ' + info.python)
  })
})
