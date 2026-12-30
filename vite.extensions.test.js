import { describe, it, expect } from 'vitest'
import { createHash } from 'node:crypto'
import { unzipSync } from 'fflate'
import { readFileSync } from 'node:fs'
import { extensionDownloads } from './vite.extensions.js'

describe('local extension downloads', () => {
  it('publishes exactly the advertised packages with matching hashes', () => {
    const plugin = extensionDownloads()
    const advertised = JSON.parse(plugin.config().define.__EXTENSION_DOWNLOADS__)
    const assets = new Map()
    plugin.generateBundle.call({ emitFile: ({ fileName, source }) => assets.set(fileName, source) })
    expect(assets.size).toBe(Object.keys(advertised).length)
    for (const file of Object.values(advertised)) {
      const source = assets.get(file.fileName)
      expect(createHash('sha256').update(source).digest('hex')).toBe(file.sha256)
    }
    const chrome = unzipSync(assets.get(advertised.chrome.fileName))
    const manifest = JSON.parse(readFileSync('extension/manifest.json', 'utf8'))
    expect(advertised.chrome.version).toBe(manifest.version)
    for (const path of [manifest.background.service_worker, manifest.options_page,
      manifest.action.default_popup, ...Object.values(manifest.icons),
      ...manifest.web_accessible_resources.flatMap(group => group.resources)]) {
      expect(chrome[path]?.length).toBeGreaterThan(0)
    }
    expect(Object.keys(chrome).some(path => path.includes('.test.'))).toBe(false)
    if (advertised.vscode) {
      expect(unzipSync(assets.get(advertised.vscode.fileName))['extension/dist/extension.js'].length).toBeGreaterThan(0)
    }
  })
})
