import { createHash } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { unzipSync, zipSync, strFromU8 } from 'fflate'

// Only ship runtime files. Never include an operator's local config or test files.
const chromeFiles = [
  'manifest.json', 'background.js', 'content/content.js',
  'icons/16.png', 'icons/32.png', 'icons/48.png', 'icons/128.png',
  'options/options.html', 'options/options.js', 'popup/popup.html', 'popup/popup.js',
  'shared/api.js', 'shared/settings.js', 'shared/text.js', 'shared/theme.css', 'shared/voices.js',
  'toolbar/toolbar.css', 'toolbar/toolbar.html', 'toolbar/toolbar.js',
]

export function extensionDownloads() {
  const assets = new Map()
  const downloads = {}
  function add(id, prefix, version, suffix, source) {
    if (!/^\d+(\.\d+){2,3}$/.test(version)) throw new Error('Invalid extension version')
    const name = prefix + '-' + version + '.' + suffix
    const sha256 = createHash('sha256').update(source).digest('hex')
    const fileName = 'downloads/' + sha256.slice(0, 16) + '/' + name
    assets.set(fileName, source)
    downloads[id] = { version, fileName, name, sha256, bytes: source.length }
  }
  const chrome = Object.fromEntries(chromeFiles.map(path =>
    [path, readFileSync(new URL('./extension/' + path, import.meta.url))]))
  const manifest = JSON.parse(chrome['manifest.json'])
  add('chrome', 'natural-reader-extension', manifest.version, 'zip',
    zipSync(chrome, { mtime: new Date(2000, 0, 1) }))

  const vsix = new URL('./local-packages/reader.vsix', import.meta.url)
  if (existsSync(vsix)) {
    const bytes = readFileSync(vsix)
    const files = unzipSync(bytes)
    const pkg = JSON.parse(strFromU8(files['extension/package.json']))
    if (pkg.name !== 'natural-reader-vscode' || pkg.publisher !== 'natural-reader' ||
        pkg.main !== './dist/extension.js' || !files['extension.vsixmanifest'] ||
        !files['extension/dist/extension.js'] || !files['extension/dist/webview.js']) {
      throw new Error('Expected a complete Natural Reader VSIX')
    }
    add('vscode', pkg.name, pkg.version, 'vsix', bytes)
  }

  return {
    name: 'reader-extensions',
    config: () => ({ define: { __EXTENSION_DOWNLOADS__: JSON.stringify(downloads) } }),
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const source = assets.get(req.url.split('?')[0].slice(1))
        if (!source) return next()
        res.setHeader('Content-Type', 'application/octet-stream')
        res.end(source)
      })
    },
    generateBundle() {
      for (const [fileName, source] of assets) this.emitFile({ type: 'asset', fileName, source })
    },
  }
}
