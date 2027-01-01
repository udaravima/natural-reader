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
        expect(scripts.map((m) => m[1].trim())).toEqual(['src="__MERMAID_FILE__"', 'src="__FRAME_JS__"'])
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

// Mermaid 12.4.0's themes draw an edge label's background box (`.edgeLabel rect`, state diagrams' `.edgeLabel .label
// rect`, HTML labels' `.labelBkg`) half see-through, so the edge line shows through the text like a strike-through.
// The frame's own base config makes the box opaque, in the theme's own colour.
describe('opaque edge labels', () => {
    const COLOUR = { default: '#e8e8e8', dark: '#585858' }

    it.each(['default', 'dark'])('buildConfig carries the opaque edge-label rule in the %s theme\'s colour', (theme) => {
        const css = frame.buildConfig({ theme, htmlLabels: false }).themeCSS
        expect(typeof css).toBe('string')
        for (const selector of ['.edgeLabel rect', '.edgeLabel .label rect', '.edgeLabel[data-look="neo"] rect']) {
            expect(css).toContain(selector)
        }
        expect(css).toContain('.labelBkg')
        expect(css).toContain('opacity:1 !important')
        expect(css).toContain(`fill:${COLOUR[theme]} !important`)
        expect(css).toContain(`background-color:${COLOUR[theme]} !important`)
        expect(css).not.toMatch(/url\(|@import/i)
    })

    it('does not add a themeCSS key to the locked list', () => {
        expect(frame.SECURE_KEYS).toContain('themeCSS')
        expect(frame.buildConfig({ theme: 'dark', htmlLabels: true }).secure).toContain('themeCSS')
    })

    // The real Mermaid, as the frame configures it: a diagram's own directive must neither replace nor clear the rule.
    describe('with the real Mermaid', () => {
        const directive = (css) => `%%{init: {"themeCSS": ${JSON.stringify(css)}}}%%\nflowchart TD\n    A-->B`

        it.each(['default', 'dark'])('a diagram\'s init directive cannot replace or clear it (%s)', async (theme) => {
            const { default: mermaid } = await import('mermaid')
            const config = frame.buildConfig({ theme, htmlLabels: false })
            mermaid.initialize(config)
            for (const evil of ['.edgeLabel rect { opacity: 0.1 }', '']) {
                await mermaid.parse(directive(evil))
                expect(mermaid.mermaidAPI.getConfig().themeCSS).toBe(config.themeCSS)
            }
        })

        it('would let the directive win if themeCSS were not locked (the test can tell)', async () => {
            const { default: mermaid } = await import('mermaid')
            mermaid.initialize({ ...frame.buildConfig({ theme: 'default', htmlLabels: false }), secure: frame.SECURE_KEYS.filter((key) => key !== 'themeCSS') })
            await mermaid.parse(directive('.edgeLabel rect { opacity: 0.1 }'))
            expect(mermaid.mermaidAPI.getConfig().themeCSS).toBe('.edgeLabel rect { opacity: 0.1 }')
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

// What Mermaid 12.4.0 really returns for style statements in state, class and block diagrams (walk, Step 4): the url()
// sits in <style> text as `…!important` rules, and in an element's style attribute. `click … href` leaves an <a>.
const ATTACKER = 'attacker.invalid'
const STATE_SVG = '<svg id="nrd-29" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>#nrd-29{font-family:"trebuchet ms",verdana,arial,sans-serif;}' +
    '#nrd-29 .bad rect{fill:rgb(255, 0, 0)!important;stroke:url("https://attacker.invalid/state.png")!important;}' +
    '#nrd-29 .bad path{fill:rgb(255, 0, 0)!important;stroke:url("https://attacker.invalid/state.png")!important;}</style>' +
    '<g><defs><marker id="nrd-29_arrow"><path d="M0 0"/></marker></defs><path marker-end="url(#nrd-29_arrow)" d="M1 1"/></g></svg>'
const CLASS_SVG = '<svg id="nrd-30" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>#nrd-30 .A rect{stroke:url("https://attacker.invalid/class.png")!important;}' +
    '#nrd-30 .A path{stroke:url("https://attacker.invalid/class.png")!important;background:url("https://attacker.invalid/class-style.png")!important;}</style>' +
    '<g class="divider" style="fill:#f00;stroke:url(https://attacker.invalid/class.png);fill:#f00;background:url(https://attacker.invalid/class-style.png)"></g></svg>'
const BLOCK_SVG = '<svg id="nrd-31" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>#nrd-31 .bad ellipse{fill:rgb(255, 0, 0)!important;stroke:url("https://attacker.invalid/block.png")!important;}</style>' +
    '<g/><defs/></svg>'
const CLICK_SVG = '<svg id="nrd-32" xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><g class="nodes">' +
    '<a xlink:href="https://attacker.invalid/landing" data-look="neo" transform="translate(1,1)"><g class="node"><text>click me</text></g></a></g></svg>'

// The path that ships: Mermaid's string through finishSvg, read back the way an opened page parses it. More cases,
// by namespace, in frame.inert.test.js.
function inertSvg(html) {
    const { svg } = frame.finishSvg(html, window)
    return new DOMParser().parseFromString(svg, 'image/svg+xml').documentElement
}
// The same string through the same parses and sizing, with nothing removed.
function plainSvg(html) {
    const svg = new DOMParser().parseFromString(html, 'text/html').querySelector('svg')
    frame.sizeSvg(svg)
    return new DOMParser().parseFromString(new XMLSerializer().serializeToString(svg), 'image/svg+xml').documentElement
}
const outer = (svg) => svg.outerHTML

describe('makeInert', () => {
    it.each([
        ['state', STATE_SVG], ['class', CLASS_SVG], ['block-beta', BLOCK_SVG], ['click href', CLICK_SVG],
    ])('removes every outside address Mermaid left in a %s diagram', (_name, html) => {
        expect(html).toContain(ATTACKER)
        expect(outer(inertSvg(html))).not.toContain(ATTACKER)
    })

    it('keeps the rest of a state diagram: the font rule, the fill, and the #-marker', () => {
        const out = outer(inertSvg(STATE_SVG))
        expect(out).toContain('font-family:"trebuchet ms",verdana,arial,sans-serif;')
        expect(out).toContain('fill:rgb(255, 0, 0)!important')
        expect(out).toContain('marker-end="url(#nrd-29_arrow)"')
    })

    it('removes the url() from an element\'s style attribute but keeps its other declarations', () => {
        const svg = inertSvg(CLASS_SVG)
        const style = svg.querySelector('g.divider').getAttribute('style')
        expect(style).toContain('fill:#f00')
        expect(style).not.toMatch(/url\(/i)
    })

    it('drops the href of a click link but keeps the link\'s content', () => {
        const svg = inertSvg(CLICK_SVG)
        const a = svg.querySelector('a')
        expect(a).not.toBeNull()
        expect(a.attributes.length).toBe(2) // data-look and transform only
        expect(a.textContent).toBe('click me')
    })

    it.each([
        ['spaces and an upper-case scheme', 'url( "HTTPS://attacker.invalid/a" )'],
        ['a CSS escape for the h', 'url(\\68ttps://attacker.invalid/a)'],
        ['a CSS escape for the u', '\\75rl(https://attacker.invalid/a)'],
        ['an escaped r', 'u\\rl(https://attacker.invalid/a)'],
        ['a six-digit hex escape with its space', 'url(\\000068 ttps://attacker.invalid/a)'],
        ['a protocol-relative address', 'url(//attacker.invalid/a)'],
        ['single quotes', "URL('https://attacker.invalid/a')"],
        ['an unquoted address', 'url(https://attacker.invalid/a)'],
        ['a data address', 'url(data:image/svg+xml;base64,AAAA)'],
        ['image-set', 'image-set("https://attacker.invalid/a" 1x)'],
        ['a comment between', 'url(/**/https://attacker.invalid/a)'],
    ])('removes %s in a style attribute', (_name, value) => {
        const svg = inertSvg(`<svg viewBox="0 0 1 1"><rect style="fill:red;background:${value.replace(/"/g, '&quot;')};stroke:blue"/></svg>`)
        const style = svg.querySelector('rect').getAttribute('style')
        expect(style).not.toMatch(/attacker|data:|\/\/|url\(|image-set\(/i)
        expect(style).toContain('fill:red')
        expect(style).toContain('stroke:blue')
    })

    it('removes an unterminated url( in a style element', () => {
        const svg = inertSvg('<svg viewBox="0 0 1 1"><style>a{fill:red}b{background:url(https://attacker.invalid/a</style></svg>')
        expect(svg.querySelector('style').textContent).not.toMatch(/attacker|url\(/i)
        expect(svg.querySelector('style').textContent).toContain('a{fill:red}')
    })

    it('removes @import rules, quoted, url() and upper-case, and keeps the rules around them', () => {
        const css = '@import "https://attacker.invalid/a.css";\n.a{fill:red}\n@IMPORT url(https://attacker.invalid/b.css) screen;.b{fill:blue}@import\'x.css\''
        const text = inertSvg(`<svg viewBox="0 0 1 1"><style>${css}</style></svg>`).querySelector('style').textContent
        expect(text).not.toMatch(/@import|attacker|x\.css/i)
        expect(text).toContain('.a{fill:red}')
        expect(text).toContain('.b{fill:blue}')
    })

    it('removes an outside url() in a presentation attribute', () => {
        const svg = inertSvg('<svg viewBox="0 0 1 1"><rect fill="url(https://attacker.invalid/a)" filter="url(#f)"/></svg>')
        const rect = svg.querySelector('rect')
        expect(rect.getAttribute('fill')).not.toMatch(/attacker|url\(/i)
        expect(rect.getAttribute('filter')).toBe('url(#f)')
    })

    it('removes href and xlink:href that are not #-fragments, on <a>, <image> and <use>', () => {
        const svg = inertSvg('<svg viewBox="0 0 1 1" xmlns:xlink="http://www.w3.org/1999/xlink"><a href="https://attacker.invalid/a"><a xlink:href="//attacker.invalid/b"></a></a>' +
            '<image href="https://attacker.invalid/c"/><image xlink:href="data:image/png;base64,AAAA"/><use href="https://attacker.invalid/d#x"/><a href="javascript:window.__pwned=1"/></svg>')
        expect(outer(svg)).not.toMatch(/attacker|data:|javascript/i)
        expect([...svg.querySelectorAll('*')].every((el) => !el.hasAttribute('href') && !el.hasAttribute('xlink:href'))).toBe(true)
    })

    it('removes on* attributes in any case, and <script> elements', () => {
        const svg = inertSvg('<svg viewBox="0 0 1 1" ONLOAD="window.__pwned=1"><rect onclick="x()" OnMouseOver="x()" width="1"/><script>window.__pwned=1</script><g><script href="x"></script></g></svg>')
        expect(outer(svg)).not.toMatch(/onload|onclick|onmouseover|<script|__pwned/i)
        expect(svg.querySelector('rect').getAttribute('width')).toBe('1')
    })

    it('removes src and srcset, and <iframe>, <object>, <embed>, <link>, <meta>, <base>, inside a foreignObject', () => {
        const svg = inertSvg('<svg viewBox="0 0 1 1"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml"><img src="https://attacker.invalid/a" srcset="https://attacker.invalid/b 2x" onerror="x()" alt="k">' +
            '<iframe src="https://attacker.invalid/f"></iframe><object data="https://attacker.invalid/o"></object><embed src="https://attacker.invalid/e"><link rel="stylesheet" href="https://attacker.invalid/l"><meta http-equiv="refresh" content="0;url=https://attacker.invalid/m"><base href="https://attacker.invalid/"><span style="background:url(https://attacker.invalid/s)">text</span></div></foreignObject></svg>')
        const out = outer(svg)
        expect(out).not.toMatch(/attacker|<iframe|<object|<embed|<link|<meta|<base|onerror|srcset/i)
        expect(svg.querySelector('img').getAttribute('alt')).toBe('k')
        expect(svg.querySelector('span').textContent).toBe('text')
    })

    it('removes an animation that would set an address later', () => {
        const svg = inertSvg('<svg viewBox="0 0 1 1"><a href="#x"><set attributeName="href" to="https://attacker.invalid/a"/><animate attributeName="xlink:href" values="https://attacker.invalid/b"/><animate attributeName="opacity" values="0;1"/></a></svg>')
        expect(outer(svg)).not.toMatch(/attacker/i)
        expect(svg.querySelectorAll('animate')).toHaveLength(1)
    })

    it('keeps #-fragments: url(#id) in styles and attributes, quoted or not, href="#x", and use', () => {
        const html = '<svg viewBox="0 0 1 1" xmlns:xlink="http://www.w3.org/1999/xlink"><style>.m{marker-end:url(#arrowhead)}.n{fill:url( "#grad" )}.o{clip-path:URL(\'#c\')}</style>' +
            '<defs><linearGradient id="grad"/><clipPath id="c"/><marker id="arrowhead"/></defs><use href="#x"/><a xlink:href="#y"><rect fill="url(#grad)" style="filter:url(#f)"/></a></svg>'
        expect(outer(inertSvg(html))).toBe(outer(plainSvg(html)))
    })

    it('leaves a diagram with nothing to remove byte for byte as it was', () => {
        const html = svgFor('nrd-1')
        expect(outer(inertSvg(html))).toBe(outer(plainSvg(html)))
    })

    it('is part of the post path: a drawing with outside addresses is posted inert', async () => {
        const { post } = begin(fakeMermaid(async () => ({ svg: STATE_SVG.replace('<svg ', '<svg width="100%" ') })))
        send(renderMsg())
        await flush()
        const [reply] = replies(post)
        expect(reply.type).toBe('result')
        expect(reply.svg).not.toContain(ATTACKER)
        expect(reply.svg).toContain('marker-end="url(#nrd-29_arrow)"')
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

describe('an SVG someone wrote', () => {
    const NS = 'xmlns="http://www.w3.org/2000/svg"'
    const draw = async (text) => {
        const { mermaid, post } = begin()
        send({ type: 'render', kind: 'svg', id: 's1', text })
        await flush()
        expect(mermaid.render).not.toHaveBeenCalled()
        return replies(post)[0]
    }
    const drawn = async (text) => {
        const reply = await draw(text)
        expect(reply).toMatchObject({ type: 'result', id: 's1' })
        return new DOMParser().parseFromString(reply.svg, 'image/svg+xml').documentElement
    }

    it('one with broken code says so, of a drawing', async () => {
        expect(await draw('<svg viewBox="0 0 9 9"><g><rect</svg>')).toMatchObject({
            type: 'error', message: "This drawing can't be shown: its code is broken or not safe." })
    })
    it('comes back whole: gradients, filters, markers, text and its animations', async () => {
        const root = await drawn(`<svg ${NS} viewBox="0 0 80 40"><defs><linearGradient id="g"><stop stop-color="#123"/></linearGradient>
            <filter id="f"><feGaussianBlur stdDeviation="2"/></filter><marker id="m"><path d="M0 0"/></marker></defs>
            <rect width="80" height="40" fill="url(#g)"/><path d="M0 0H9" marker-end="url(#m)" filter="url(#f)"/>
            <circle r="2"><animateMotion dur="2s" repeatCount="indefinite" path="M0 0H9"/></circle>
            <text>A \u2192 B<animate attributeName="opacity" values="1;0" dur="1s"/></text></svg>`)
        expect(root.querySelector('rect').getAttribute('fill')).toBe('url(#g)')
        expect(root.querySelector('path[marker-end]').getAttribute('filter')).toBe('url(#f)')
        expect(root.querySelector('animateMotion').getAttribute('path')).toBe('M0 0H9')
        expect(root.querySelector('animate').getAttribute('attributeName')).toBe('opacity')
    })

    it('comes back without anything that runs, loads or leads away', async () => {
        const root = await drawn(`<svg ${NS} viewBox="0 0 9 9" onload="alert(1)"><script>alert(1)</script><style>@import "https://attacker.invalid/a.css"; rect { fill: url(https://attacker.invalid/b) }</style>
            <image href="https://attacker.invalid/c.png"/><a href="javascript:alert(1)"><text>x</text></a><rect onclick="alert(1)"/>
            <a><animate attributeName="href" to="javascript:alert(1)"/></a><foreignObject><iframe src="https://attacker.invalid/"></iframe></foreignObject></svg>`)
        expect(root.outerHTML).not.toMatch(/attacker|alert|<script|<iframe|onload|onclick/)
        expect(root.querySelector('text').textContent).toBe('x')
    })

    it('forgives a missing xmlns, an XML heading and a bare ampersand', async () => {
        const root = await drawn('<?xml version="1.0"?>\n<!-- keys -->\n<svg viewBox="0 0 9 9"><text>Salt & pepper</text></svg>')
        expect(root.namespaceURI).toBe('http://www.w3.org/2000/svg')
        expect(root.textContent).toBe('Salt & pepper')
    })

    it.each([
        ['its own size', 'width="300" height="100px" viewBox="0 0 30 10"', 300, 100, '0 0 30 10'],
        ['its viewBox when the width is a share of the page', 'width="100%" viewBox="0 0 800 480"', 800, 480, '0 0 800 480'],
        ['a viewBox made from its size, so that it can shrink', 'width="300" height="100"', 300, 100, '0 0 300 100'],
        ['the height that belongs to its width', 'width="400" viewBox="0 0 20 10"', 400, 200, '0 0 20 10'],
        ['a size to be seen at, for an icon', 'viewBox="0 0 24 24"', 240, 240, '0 0 24 24'],
        ['the same for an icon that asks for its few pixels', 'width="24px" height="12px" viewBox="0 0 48 24"', 240, 120, '0 0 48 24'],
        ['the same without a viewBox', 'width="16" height="32"', 120, 240, '0 0 16 32'],
        ['a browser\'s size when it has none', '', 300, 150, '0 0 300 150'],
        ['its viewBox, not the size in its style', 'viewBox="0 0 800 480" style="width: 100%; max-width: 90px; color: red"', 800, 480, '0 0 800 480'],
    ])('gets %s', async (_, attributes, width, height, viewBox) => {
        const reply = await draw(`<svg ${NS} ${attributes}><path d="M0 0"/></svg>`)
        expect(reply).toMatchObject({ width, height })
        const root = new DOMParser().parseFromString(reply.svg, 'image/svg+xml').documentElement
        expect([root.getAttribute('width'), root.getAttribute('height'), root.getAttribute('viewBox')]).toEqual([String(width), String(height), viewBox])
        expect(root.getAttribute('style') || '').not.toMatch(/width|height/)
    })

    it.each([
        [true, '<rect width="80" height="40" fill="#123"/>'],
        [true, '<defs><rect width="1" height="1"/></defs><rect width="100%" height="100%"/>'],
        [true, '<rect x="-1" y="-1" width="82" height="42" style="fill: navy"/>'],
        [false, '<rect width="80" height="40" fill="none" stroke="red"/>'],
        [false, '<rect x="10" y="10" width="20" height="20"/><text>a</text>'],
        [false, '<path d="M0 0H9"/>'],
    ])('says whether it brings its own background: %s for %s', async (covered, inside) => {
        expect((await draw(`<svg ${NS} viewBox="0 0 80 40">${inside}</svg>`)).covered).toBe(covered)
    })

    it('is refused when a few lines would grow into millions of shapes', async () => {
        const layers = Array.from({ length: 12 }, (_, i) => `<g id="l${i + 1}">${`<use href="#l${i}"/>`.repeat(10)}</g>`).join('')
        const reply = await draw(`<svg ${NS} viewBox="0 0 9 9"><defs><path id="l0" d="M0 0"/>${layers}</defs><use href="#l12"/></svg>`)
        expect(reply).toEqual({ type: 'error', id: 's1', message: 'The drawing is too large to show.' })
    })

    // The browser finds these parts all the same (`#%61` is `#a`), so their copies can't go uncounted.
    it.each([
        ['% codes', '#%61'],
        ['a tab', '#&#9;a'],
        ['a line end', '#a&#10;b'],
    ])('is refused when it names a part with %s', async (_, href) => {
        expect(await draw(`<svg ${NS} viewBox="0 0 9 9"><defs><path id="a" d="M0 0"/></defs><use href="${href}"/></svg>`))
            .toEqual({ type: 'error', id: 's1', message: "This drawing can't be shown: its code is broken or not safe." })
    })

    it.each([['a', '#a'], ['a', ' #a '], ['a b', '#a b'], ['a\u00a0', '#a\u00a0']])('counts the copies of %j named as %j', async (id, href) => {
        const part = `<g id="${id}">${'<path d="M0 0"/>'.repeat(300)}</g>`
        expect(await draw(`<svg ${NS} viewBox="0 0 9 9"><defs>${part}</defs>${`<use href="${href}"/>`.repeat(200)}</svg>`))
            .toEqual({ type: 'error', id: 's1', message: 'The drawing is too large to show.' })
    })

    // A count cut short at a loop is too low, and used again it hides what the other parts repeat.
    it.each([
        ['itself', '<g id="a"><use href="#a"/></g>'],
        ['each other', '<defs><g id="a"><use href="#b"/></g><g id="b"><use href="#a"/></g></defs><use href="#b"/>'],
    ])('is refused when parts repeat %s', async (_, inside) => {
        expect(await draw(`<svg ${NS} viewBox="0 0 9 9">${inside}</svg>`))
            .toEqual({ type: 'error', id: 's1', message: "This drawing can't be shown: its code is broken or not safe." })
    })

    it('says so when the block holds no drawing', async () => {
        expect(await draw('just words')).toEqual({ type: 'error', id: 's1', message: 'There is no drawing in this block.' })
    })
})
