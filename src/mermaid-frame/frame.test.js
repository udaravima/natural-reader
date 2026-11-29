// The renderer frame's script, run the way the browser runs it: evaluated from its file text as a classic script.
// `globalThis.mermaid` is never set here, so the script doesn't start itself; each test calls `start` with a fake.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// By path, not `new URL(..., import.meta.url)`: jsdom's URL resolves against its own http base.
const dir = dirname(fileURLToPath(import.meta.url))
const FRAME_JS = readFileSync(join(dir, 'frame.js'), 'utf8')
const FRAME_HTML = readFileSync(join(dir, 'frame.html'), 'utf8')

const MERMAID_DEFAULT_SECURE = ['secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges']
const ADDED_SECURE = ['theme', 'themeVariables', 'themeCSS', 'fontFamily', 'altFontFamily', 'darkMode', 'htmlLabels']

const svgFor = (id, viewBox = '0 0 640 320') =>
    `<svg id="${id}" width="100%" xmlns="http://www.w3.org/2000/svg" style="max-width: 640px;"` +
    (viewBox ? ` viewBox="${viewBox}"` : '') + '><g class="node"><text>a</text></g></svg>'

function deferred() {
    let resolve, reject
    const promise = new Promise((res, rej) => { resolve = res; reject = rej })
    return { promise, resolve, reject }
}

const flush = async () => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setTimeout(r, 0)) }

let frame
let stops

function load() {
    delete globalThis.__nrMermaidFrame
    new Function(FRAME_JS)()
    return globalThis.__nrMermaidFrame
}

function fakeMermaid(render) {
    return {
        initialize: vi.fn(),
        render: vi.fn(render ?? (async (id) => ({ svg: svgFor(id) }))),
    }
}

function begin(mermaid = fakeMermaid()) {
    const post = vi.fn()
    stops.push(frame.start({ mermaid, post, doc: document }))
    return { mermaid, post }
}

const renderMsg = (over = {}) => ({ type: 'render', id: 'r1', text: 'flowchart TD\n A-->B', theme: 'default', htmlLabels: false, ...over })

function send(data, source = window.parent) {
    window.dispatchEvent(new MessageEvent('message', { data, source }))
}

const replies = (post) => post.mock.calls.map(([msg]) => msg).filter((msg) => msg.type !== 'ready')

beforeEach(() => {
    stops = []
    frame = load()
})

afterEach(() => {
    stops.forEach((stop) => stop())
    delete globalThis.__nrMermaidFrame
    delete globalThis.mermaid
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
    document.body.replaceChildren()
})

describe('auto-start', () => {
    // How the browser runs it: mermaid.min.js has set globalThis.mermaid, then frame.js runs and starts itself.
    function autoStart(origin) {
        if (origin !== 'jsdom') vi.stubGlobal('origin', origin)
        const mermaid = fakeMermaid()
        globalThis.mermaid = mermaid
        const postMessage = vi.spyOn(window, 'postMessage').mockImplementation(() => {})
        frame = load()
        return { mermaid, postMessage }
    }

    it('starts only in an opaque origin: sandboxed without allow-same-origin', () => {
        const { mermaid, postMessage } = autoStart('null')
        stops.push(frame.start({ mermaid, post: vi.fn(), doc: document })) // the same stop, so afterEach ends it
        expect(mermaid.initialize).toHaveBeenCalledTimes(1)
        expect(postMessage).toHaveBeenCalledWith({ type: 'ready' }, '*')
    })

    it.each([
        ['the app\'s own origin (unsandboxed, or allow-same-origin)', 'jsdom'],
        ['an origin the browser does not report', undefined],
        ['a non-null origin string', 'http://localhost:5173'],
    ])('refuses to start in %s: no ready, and a render request draws nothing', async (_name, origin) => {
        const { mermaid, postMessage } = autoStart(origin)
        expect(String(globalThis.origin)).not.toBe('null')
        send(renderMsg())
        await flush()
        expect(mermaid.initialize).not.toHaveBeenCalled()
        expect(mermaid.render).not.toHaveBeenCalled()
        expect(postMessage).not.toHaveBeenCalled()
    })
})

describe('frame.html', () => {
    it('carries the exact CSP and dns-prefetch metas before any script', () => {
        const csp = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'unsafe-inline'">`
        const dns = '<meta http-equiv="x-dns-prefetch-control" content="off">'
        expect(FRAME_HTML).toContain(csp)
        expect(FRAME_HTML).toContain(dns)
        const firstScript = FRAME_HTML.indexOf('<script')
        expect(FRAME_HTML.indexOf(csp)).toBeLessThan(firstScript)
        expect(FRAME_HTML.indexOf(dns)).toBeLessThan(firstScript)
    })

    it('loads only the versioned Mermaid file and frame.js, with no inline script', () => {
        const scripts = [...FRAME_HTML.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/g)]
        expect(scripts.map((m) => m[1].trim())).toEqual(['src="__MERMAID_FILE__"', 'src="frame.js"'])
        expect(scripts.every((m) => m[2].trim() === '')).toBe(true)
    })
})

describe('SECURE_KEYS and buildConfig', () => {
    it('locks Mermaid\'s 6 default keys plus the 7 added ones', () => {
        expect([...frame.SECURE_KEYS].sort()).toEqual([...MERMAID_DEFAULT_SECURE, ...ADDED_SECURE].sort())
    })

    it('builds a strict config carrying the label mode at the top level and for flowcharts', () => {
        const config = frame.buildConfig({ theme: 'dark', htmlLabels: false })
        expect(config).toMatchObject({
            startOnLoad: false,
            securityLevel: 'strict',
            theme: 'dark',
            maxTextSize: 50000,
            maxEdges: 500,
            htmlLabels: false,
            flowchart: { htmlLabels: false },
        })
        expect(typeof config.fontFamily).toBe('string')
        expect([...config.secure].sort()).toEqual([...frame.SECURE_KEYS].sort())
        expect(frame.buildConfig({ theme: 'default', htmlLabels: true })).toMatchObject({
            theme: 'default', htmlLabels: true, flowchart: { htmlLabels: true },
        })
    })
})

describe('sizeSvg', () => {
    it('sets pixel width and height from the viewBox', () => {
        const svg = new DOMParser().parseFromString(svgFor('x', '-8 -8 640 320'), 'text/html').querySelector('svg')
        expect(frame.sizeSvg(svg)).toEqual({ width: 640, height: 320 })
        expect(svg.getAttribute('width')).toBe('640')
        expect(svg.getAttribute('height')).toBe('320')
    })
})

describe('start', () => {
    it('initializes Mermaid with the default theme and plain labels, then posts ready', () => {
        const { mermaid, post } = begin()
        expect(mermaid.initialize).toHaveBeenCalledTimes(1)
        expect(mermaid.initialize).toHaveBeenCalledWith(frame.buildConfig({ theme: 'default', htmlLabels: false }))
        expect(post.mock.calls).toEqual([[{ type: 'ready' }]])
    })

    it('is idempotent: a second start neither re-initializes, re-posts ready nor adds a listener', async () => {
        const { mermaid, post } = begin()
        const second = vi.fn()
        stops.push(frame.start({ mermaid, post: second, doc: document }))
        expect(mermaid.initialize).toHaveBeenCalledTimes(1)
        expect(second).not.toHaveBeenCalled()
        send(renderMsg())
        await flush()
        expect(mermaid.render).toHaveBeenCalledTimes(1)
        expect(replies(post)).toHaveLength(1)
    })

    it('draws on an off-screen, laid-out, hidden stage (never display:none)', () => {
        begin()
        const stages = document.body.querySelectorAll('div')
        expect(stages).toHaveLength(1)
        const style = stages[0].style
        expect(style.position).toBe('fixed')
        expect(style.left).toBe('-10000px')
        expect(style.top).toBe('0px')
        expect(style.width).toBe('1200px')
        expect(style.visibility).toBe('hidden')
        expect(style.display).not.toBe('none')
    })
})

describe('messages', () => {
    it('ignores anything that is not a well-typed render request', async () => {
        const { mermaid, post } = begin()
        const bad = [
            null, 'render', 42, {}, { type: 'ping' },
            renderMsg({ type: 'RENDER' }),
            renderMsg({ id: 1 }),
            renderMsg({ id: undefined }),
            renderMsg({ text: 5 }),
            renderMsg({ text: undefined }),
            renderMsg({ theme: 'forest' }),
            renderMsg({ theme: undefined }),
            renderMsg({ htmlLabels: 'false' }),
            renderMsg({ htmlLabels: undefined }),
        ]
        bad.forEach((data) => send(data))
        await flush()
        expect(mermaid.render).not.toHaveBeenCalled()
        expect(replies(post)).toEqual([])
    })

    it('ignores a render request that does not come from the parent page', async () => {
        const { mermaid, post } = begin()
        const other = document.createElement('iframe')
        document.body.appendChild(other)
        send(renderMsg(), other.contentWindow)
        send(renderMsg(), null)
        await flush()
        expect(mermaid.render).not.toHaveBeenCalled()
        expect(replies(post)).toEqual([])
    })
})

describe('rendering', () => {
    it('renders with ids nrd-<n> on the stage, and replies with the request id, pixel size and sized SVG', async () => {
        const { mermaid, post } = begin()
        send(renderMsg({ id: 'first' }))
        await flush()
        send(renderMsg({ id: 'second' }))
        await flush()
        const [[id1, text1, stage1], [id2, , stage2]] = mermaid.render.mock.calls
        expect([id1, id2]).toEqual(['nrd-1', 'nrd-2'])
        expect(text1).toBe('flowchart TD\n A-->B')
        expect(stage1).toBe(stage2)
        expect(stage1.style.visibility).toBe('hidden')
        const [first, second] = replies(post)
        expect(first).toMatchObject({ type: 'result', id: 'first', width: 640, height: 320 })
        expect(Object.keys(first).sort()).toEqual(['height', 'id', 'svg', 'type', 'width'])
        expect(first.svg).toContain('width="640"')
        expect(first.svg).toContain('height="320"')
        expect(first.svg).not.toContain('100%')
        expect(first.svg.startsWith('<svg')).toBe(true)
        expect(first.svg).toContain('xmlns="http://www.w3.org/2000/svg"')
        expect(second).toMatchObject({ type: 'result', id: 'second' })
    })

    it('turns HTML-only markup in Mermaid\'s string into well-formed XML', async () => {
        const html = '<svg id="nrd-1" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><foreignObject>' +
            '<div xmlns="http://www.w3.org/1999/xhtml">a<br>b&nbsp;c</div></foreignObject></svg>'
        const { post } = begin(fakeMermaid(async () => ({ svg: html })))
        send(renderMsg())
        await flush()
        const [reply] = replies(post)
        expect(reply.type).toBe('result')
        const xml = new DOMParser().parseFromString(reply.svg, 'image/svg+xml')
        expect(xml.getElementsByTagName('parsererror')).toHaveLength(0)
        expect(xml.documentElement.textContent).toBe('ab c')
    })

    it('runs two renders posted together one after the other', async () => {
        const gates = [deferred(), deferred()]
        const mermaid = fakeMermaid(async (id) => {
            await gates[Number(id.slice(4)) - 1].promise
            return { svg: svgFor(id) }
        })
        const { post } = begin(mermaid)
        send(renderMsg({ id: 'a' }))
        send(renderMsg({ id: 'b' }))
        await flush()
        expect(mermaid.render).toHaveBeenCalledTimes(1)
        gates[1].resolve()
        await flush()
        expect(mermaid.render).toHaveBeenCalledTimes(1)
        expect(replies(post)).toEqual([])
        gates[0].resolve()
        await flush()
        expect(mermaid.render).toHaveBeenCalledTimes(2)
        expect(replies(post).map((m) => m.id)).toEqual(['a', 'b'])
    })

    it('re-initializes only when the theme or the label mode changes', async () => {
        const { mermaid } = begin()
        const steps = [
            { theme: 'default', htmlLabels: false },
            { theme: 'dark', htmlLabels: false },
            { theme: 'dark', htmlLabels: false },
            { theme: 'dark', htmlLabels: true },
            { theme: 'dark', htmlLabels: true },
            { theme: 'default', htmlLabels: true },
        ]
        for (const step of steps) {
            send(renderMsg(step))
            await flush()
        }
        expect(mermaid.initialize.mock.calls.map(([config]) => [config.theme, config.htmlLabels])).toEqual([
            ['default', false], ['dark', false], ['dark', true], ['default', true],
        ])
        expect(mermaid.render).toHaveBeenCalledTimes(steps.length)
    })

    it('posts a thrown parse error as type error, cut to 500 characters, and keeps serving', async () => {
        let calls = 0
        const mermaid = fakeMermaid(async (id) => {
            calls += 1
            if (calls === 1) throw new Error('Parse error on line 2: ' + 'x'.repeat(2000))
            if (calls === 2) throw 'not an Error'
            return { svg: svgFor(id) }
        })
        const { post } = begin(mermaid)
        send(renderMsg({ id: 'e1' }))
        send(renderMsg({ id: 'e2' }))
        send(renderMsg({ id: 'ok' }))
        await flush()
        const [e1, e2, ok] = replies(post)
        expect(e1).toEqual({ type: 'error', id: 'e1', message: expect.stringMatching(/^Parse error on line 2: x+$/) })
        expect(e1.message.length).toBeLessThanOrEqual(500)
        expect(e2).toEqual({ type: 'error', id: 'e2', message: expect.any(String) })
        expect(e2.message.length).toBeGreaterThan(0)
        expect(ok).toMatchObject({ type: 'result', id: 'ok' })
    })

    it('posts an error when the drawing has no usable viewBox', async () => {
        const { post } = begin(fakeMermaid(async (id) => ({ svg: svgFor(id, null) })))
        send(renderMsg())
        await flush()
        expect(replies(post)).toEqual([{ type: 'error', id: 'r1', message: expect.any(String) }])
    })

    it('removes leftover #nrd-<n> and #dnrd-<n> nodes after a failed or a finished render', async () => {
        const leave = (id) => {
            const div = document.createElement('div')
            div.id = `d${id}`
            document.body.appendChild(div)
            const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
            svg.id = id
            document.body.appendChild(svg)
        }
        let calls = 0
        const { post } = begin(fakeMermaid(async (id) => {
            leave(id)
            calls += 1
            if (calls === 1) throw new Error('Syntax error in text')
            return { svg: svgFor(id) }
        }))
        send(renderMsg({ id: 'bad' }))
        send(renderMsg({ id: 'good' }))
        await flush()
        expect(replies(post).map((m) => m.type)).toEqual(['error', 'result'])
        for (const id of ['nrd-1', 'dnrd-1', 'nrd-2', 'dnrd-2']) expect(document.getElementById(id)).toBeNull()
    })
})
