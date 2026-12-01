// The frame's drawing must stay inert even opened as its own page. Its blob: URL carries the app's origin, so "Open
// image in new tab" turns the SVG into a same-origin document, outside the image wall. These tests run the post path
// (start, a render request, the reply) and read the reply the way that page does: as an image/svg+xml document, with
// elements and attributes matched by namespace and local name, never by prefixed names.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const dir = dirname(fileURLToPath(import.meta.url))
const FRAME_JS = readFileSync(join(dir, 'frame.js'), 'utf8')
const SAMPLE_MD = readFileSync(join(dir, '../../docs/samples/rich-markdown-sample.md'), 'utf8')

const SVG_NS = 'http://www.w3.org/2000/svg'
const XLINK_NS = 'http://www.w3.org/1999/xlink'
const XHTML_NS = 'http://www.w3.org/1999/xhtml'
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
const XML_NS = 'http://www.w3.org/XML/1998/namespace'
const ATTACKER = 'attacker.invalid'
const REFUSED = 'This diagram could not be made safe to show.'

let frame
const OFFSET_WIDTH = Object.getOwnPropertyDescriptor(window.HTMLElement.prototype, 'offsetWidth')

beforeEach(() => {
    delete globalThis.__nrMermaidFrame
    new Function(FRAME_JS)()
    frame = globalThis.__nrMermaidFrame
    // jsdom has no layout, and real Mermaid measures: every box is 50 x 20, and the stage is 1200 wide (gantt).
    window.SVGElement.prototype.getBBox = () => ({ x: 0, y: 0, width: 50, height: 20 })
    window.SVGElement.prototype.getComputedTextLength = () => 40
    Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', { configurable: true, get: () => 1200 })
})

afterEach(() => {
    delete globalThis.__nrMermaidFrame
    delete window.SVGElement.prototype.getBBox
    delete window.SVGElement.prototype.getComputedTextLength
    Object.defineProperty(window.HTMLElement.prototype, 'offsetWidth', OFFSET_WIDTH)
    vi.restoreAllMocks()
    document.body.replaceChildren()
})

// Starts the frame with `mermaid`, posts one render request, and returns the reply.
async function reply(mermaid, text, htmlLabels = false) {
    const post = vi.fn()
    const stop = frame.start({ mermaid, post, doc: document })
    const data = { type: 'render', id: 'w1', text, theme: 'default', htmlLabels }
    window.dispatchEvent(new MessageEvent('message', { data, source: window.parent }))
    const find = () => post.mock.calls.map(([msg]) => msg).find((msg) => msg.id === 'w1')
    await vi.waitFor(() => expect(find()).toBeTruthy(), { timeout: 10000, interval: 20 })
    stop()
    return find()
}

// A drawing as Mermaid might return it: the frame gets exactly this string back from `render`.
const drawSvg = (svg) => reply({ initialize() {}, render: async () => ({ svg }) }, 'flowchart TD\n    A-->B')
const SVG = (inner, attrs = '') =>
    `<svg xmlns="${SVG_NS}" xmlns:xlink="${XLINK_NS}" viewBox="0 0 20 20" ${attrs}>${inner}<rect width="10" height="10"/></svg>`

// The real Mermaid 12.4.0 draws `source`; also returns the string it handed the frame.
async function drawReal(source, htmlLabels = false) {
    const { default: mermaid } = await import('mermaid')
    const raw = []
    const spy = {
        initialize: (config) => mermaid.initialize(config),
        render: async (...args) => {
            const out = await mermaid.render(...args)
            raw.push(out.svg)
            return out
        },
    }
    return { msg: await reply(spy, source, htmlLabels), raw: raw[0] }
}

// The reply as the opened page parses it.
function opened(svg) {
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml')
    expect(doc.getElementsByTagNameNS('*', 'parsererror')).toHaveLength(0)
    return doc
}

// Drew, and nothing in the opened page can fetch or run: no outside address anywhere in the text, no script in any
// namespace, nothing outside SVG and XHTML, no attribute in a foreign namespace, no handler, no non-# link.
function expectInert(msg) {
    expect(msg).toMatchObject({ type: 'result' })
    expect(msg.svg).not.toContain(ATTACKER)
    expect(msg.svg).not.toContain('__pwned')
    const doc = opened(msg.svg)
    for (const el of doc.getElementsByTagNameNS('*', '*')) {
        expect(el.localName.toLowerCase()).not.toBe('script')
        expect([SVG_NS, XHTML_NS]).toContain(el.namespaceURI)
        for (const attr of el.attributes) {
            const name = attr.localName.toLowerCase()
            if (attr.namespaceURI) expect([XLINK_NS, XMLNS_NS]).toContain(attr.namespaceURI)
            expect(name.startsWith('on')).toBe(false)
            if (name === 'href') expect(attr.value).toMatch(/^#/)
        }
    }
    return doc
}

// The security review's R1 to R3: `url(#a/*)` and `url(#c*/)` look like the start and end of a comment to a sanitiser
// that strips `/*…*/` by pattern, which then never examines the real url()s between them. The browser reads them as
// a string (or a url token), so those url()s are live.
const R1_STATE = 'stateDiagram-v2\n    classDef a fill:url(#a/*)\n    classDef b stroke:url(https://attacker.invalid/r1.png),background:url(https://attacker.invalid/r1-bg.png)\n    classDef c fill:url(#c*/)\n    [*] --> S:::b\n'
const R2_CLASS = 'classDiagram\n    class A\n    style A fill:url(#a/*),background:url(https://attacker.invalid/r2-bg.png),fill:url(#c*/)\n'
const R3_BLOCK = 'block-beta\n    columns 2\n    A["a"] B["b"]\n    classDef a fill:url(#a/*)\n    classDef b stroke:url(https://attacker.invalid/r3.png),background:url(https://attacker.invalid/r3-bg.png)\n    classDef c fill:url(#c*/)\n    class A b\n'

describe('real Mermaid: a fake comment hidden in fragment url()s (review R1 to R3)', () => {
    it.each([
        ['R1, a state diagram\'s classDef', R1_STATE],
        ['R2, a class diagram\'s style statement', R2_CLASS],
        ['R3, a block diagram\'s classDef', R3_BLOCK],
    ])('%s: draws, and the opened page has no outside address', async (_name, source) => {
        const { msg, raw } = await drawReal(source)
        // The trap is really in what Mermaid returned.
        expect(raw).toContain(ATTACKER)
        expect(raw).toContain('#a/*')
        expect(raw).toContain('#c*/')
        expectInert(msg)
    })
})

describe('CSS that hides a url() from a pattern', () => {
    it.each([
        ['a /* inside a quoted string', '<style>.q{font-family:"/*"}svg{background:url(https://attacker.invalid/s4.png)}.r{font-family:"*/"}</style>'],
        ['an escaped slash before *', '<style>.q{x:\\/*}svg{background:url(https://attacker.invalid/s3.png)}.r{y:*/}</style>'],
        ['a newline that ends a string early', '<style>.q{fill:url("#a\n)}svg{background:url(https://attacker.invalid/nl.png)}.r{x:"}</style>'],
        ['an escaped quote that keeps a string open', '<style>.q{fill:url("#a\\");svg{background:url(https://attacker.invalid/q.png)}.r{x:")}</style>'],
    ])('%s, in <style> text', async (_name, inner) => {
        const doc = expectInert(await drawSvg(SVG(inner)))
        expect(doc.getElementsByTagNameNS(SVG_NS, 'style')).toHaveLength(1)
    })

    it('fake comments in a style attribute', async () => {
        const msg = await drawSvg(SVG('', 'style="fill:url(#q/*);background:url(https://attacker.invalid/s8.png);fill:url(#r*/)"'))
        expectInert(msg)
    })

    it('fake comments in a <style> inside a foreignObject (HTML labels), whose text stays', async () => {
        const html = '<foreignObject width="20" height="20"><div xmlns="http://www.w3.org/1999/xhtml"><style>p{color:red;background:url(#q/*)}' +
            'div{background:url(https://attacker.invalid/s9.png)}b{x:url(#r*/)}</style><div>hi</div></div></foreignObject>'
        const doc = expectInert(await drawSvg(SVG(html)))
        const style = doc.getElementsByTagNameNS(XHTML_NS, 'style')[0]
        expect(style.textContent).toContain('p{color:red;')
        expect([...doc.getElementsByTagNameNS(XHTML_NS, 'div')].map((div) => div.textContent)).toContain('hi')
    })
})

describe('names bound by the XML parser, not by the HTML one', () => {
    it.each([
        ['the XHTML namespace', XHTML_NS],
        ['the SVG namespace', SVG_NS],
    ])('removes a <foo:script> whose prefix is bound to %s', async (_name, ns) => {
        const msg = await drawSvg(SVG('<foo:script>window.__pwned=1;fetch("https://attacker.invalid/s10")</foo:script>', `xmlns:foo="${ns}"`))
        const doc = expectInert(msg)
        expect(doc.getElementsByTagNameNS('*', 'script')).toHaveLength(0)
    })

    it.each([
        ['<image>', '<image foo:href="https://attacker.invalid/s2.png" width="10" height="10"/>'],
        ['<a>, keeping the link\'s content', '<a foo:href="https://attacker.invalid/s2-link"><circle r="3"/></a>'],
    ])('removes a foo:href bound to the XLink namespace on %s', async (_name, inner) => {
        const doc = expectInert(await drawSvg(SVG(inner, `xmlns:foo="${XLINK_NS}"`)))
        for (const el of doc.getElementsByTagNameNS('*', '*')) expect(el.getAttributeNS(XLINK_NS, 'href')).toBeNull()
        if (inner.startsWith('<a')) expect(doc.getElementsByTagNameNS(SVG_NS, 'a')[0].getElementsByTagNameNS(SVG_NS, 'circle')).toHaveLength(1)
    })
})

describe('an element inside <style>', () => {
    it.each([
        ['a url()', '<style>svg{background:u<tspan>Q</tspan>rl(https://attacker.invalid/s1.png)}</style>'],
        ['an @import', '<style>@imp<tspan>Q</tspan>ort "https://attacker.invalid/s1b.css";</style>'],
    ])('splitting %s: the style keeps only text, with nothing to fetch', async (_name, inner) => {
        const doc = expectInert(await drawSvg(SVG(inner)))
        const style = doc.getElementsByTagNameNS(SVG_NS, 'style')[0]
        expect([...style.childNodes].filter((node) => node.nodeType !== Node.TEXT_NODE)).toEqual([]) // an emptied style has none
        expect(style.textContent).not.toMatch(/url\(|@import/i)
    })
})

describe('an HTML <template> in a foreignObject', () => {
    // The XML parser puts a template's children in its separate `content`, out of reach of a walk over the tree.
    // They are inert there, but nothing may leave that the check can't see, so the template goes.
    it('is removed with what it holds, and the label text stays', async () => {
        const html = '<foreignObject width="20" height="20"><div xmlns="http://www.w3.org/1999/xhtml"><template>' +
            '<img src="https://attacker.invalid/t.png"/><style>div{background:url(https://attacker.invalid/t2.png)}</style></template>label</div></foreignObject>'
        const doc = expectInert(await drawSvg(SVG(html)))
        expect(doc.getElementsByTagNameNS(XHTML_NS, 'template')).toHaveLength(0)
        expect(doc.getElementsByTagNameNS(XHTML_NS, 'div')[0].textContent).toBe('label')
    })
})

describe('xml:base', () => {
    it('is removed, so a #-fragment stays in this document', async () => {
        const msg = await drawSvg(SVG('<image href="#x" width="10" height="10"/><use href="#y"/>', 'xml:base="https://attacker.invalid/s6/"'))
        const doc = expectInert(msg)
        expect(doc.documentElement.getAttributeNS(XML_NS, 'base')).toBeNull()
        expect(doc.getElementsByTagNameNS(SVG_NS, 'image')[0].getAttribute('href')).toBe('#x')
        expect(doc.getElementsByTagNameNS(SVG_NS, 'use')[0].getAttribute('href')).toBe('#y')
    })
})

describe('xml:space', () => {
    // Mermaid writes `xml:space="preserve"` on text that keeps its runs of spaces, such as a gitGraph branch name.
    // It addresses nothing, so it stays; every other attribute in the XML namespace (xml:base, xml:lang) is dropped.
    const GIT = 'gitGraph\n    commit\n    branch "two  spaces   here"\n    checkout "two  spaces   here"\n    commit\n'

    it('is kept on a real gitGraph with a branch name that has repeated spaces', async () => {
        const { msg, raw } = await drawReal(GIT)
        expect(raw).toContain('xml:space')
        const doc = expectXmlSpaceOnly(msg)
        const kept = [...doc.getElementsByTagNameNS('*', '*')].filter((el) => el.getAttributeNS(XML_NS, 'space') === 'preserve')
        expect(kept.length).toBeGreaterThan(0)
        expect(msg.svg).toBe(plainXml(raw))
    }, 30000)

    it('keeps exactly xml:space: xml:base and xml:lang beside it are still dropped', async () => {
        const msg = await drawSvg(SVG('<text xml:space="preserve" xml:base="https://attacker.invalid/b/" xml:lang="en">a  b</text>'))
        const doc = expectXmlSpaceOnly(msg)
        const text = doc.getElementsByTagNameNS(SVG_NS, 'text')[0]
        expect(text.getAttributeNS(XML_NS, 'space')).toBe('preserve')
        expect(text.getAttributeNS(XML_NS, 'base')).toBeNull()
        expect(text.getAttributeNS(XML_NS, 'lang')).toBeNull()
    })

    // Like expectInert, but lets the one XML-namespace attribute through.
    function expectXmlSpaceOnly(msg) {
        expect(msg).toMatchObject({ type: 'result' })
        expect(msg.svg).not.toContain(ATTACKER)
        const doc = opened(msg.svg)
        for (const el of doc.getElementsByTagNameNS('*', '*')) {
            for (const attr of el.attributes) {
                if (attr.namespaceURI === XML_NS) expect(attr.localName).toBe('space')
                else if (attr.namespaceURI) expect([XLINK_NS, XMLNS_NS]).toContain(attr.namespaceURI)
            }
        }
        return doc
    }
})

describe('attributionsrc', () => {
    it('is dropped from an <img> in a foreignObject, and the check refuses it if it were left', async () => {
        const html = '<foreignObject width="20" height="20"><div xmlns="http://www.w3.org/1999/xhtml">' +
            '<img attributionsrc="https://attacker.invalid/a" alt="x"/></div></foreignObject>'
        const doc = expectInert(await drawSvg(SVG(html)))
        const img = doc.getElementsByTagNameNS(XHTML_NS, 'img')[0]
        expect(img.hasAttribute('attributionsrc')).toBe(false)
        const root = new DOMParser().parseFromString(SVG(html), 'image/svg+xml').documentElement
        expect(frame.findActive(root).join('\n')).toContain('attributionsrc')
    })
})

describe('fragments survive', () => {
    it('keeps url(#id) in <style> text and attributes, and #-links on <use>, <a> and <image>', async () => {
        const inner = '<style>.m{marker-end:url(#arrow)}.n{fill:url( "#g" )}.o{clip-path:URL(\'#c\')}</style>' +
            '<defs><linearGradient id="g"/><clipPath id="c"/><marker id="arrow"/></defs>' +
            '<use href="#r"/><a xlink:href="#y"><rect fill="url(#g)" style="stroke:url(\'#g\')"/></a><image href="#r"/>'
        const doc = expectInert(await drawSvg(SVG(inner)))
        const style = doc.getElementsByTagNameNS(SVG_NS, 'style')[0].textContent
        expect(style).toBe('.m{marker-end:url(#arrow)}.n{fill:url( "#g" )}.o{clip-path:URL(\'#c\')}')
        const rect = doc.getElementsByTagNameNS(SVG_NS, 'a')[0].getElementsByTagNameNS(SVG_NS, 'rect')[0]
        expect(rect.getAttribute('fill')).toBe('url(#g)')
        expect(rect.getAttribute('style')).toBe('stroke:url(\'#g\')')
        expect(doc.getElementsByTagNameNS(SVG_NS, 'use')[0].getAttribute('href')).toBe('#r')
        expect(doc.getElementsByTagNameNS(SVG_NS, 'a')[0].getAttributeNS(XLINK_NS, 'href')).toBe('#y')
    })
})

// Mermaid's own string, made into the XML the frame posts, with nothing removed.
function plainXml(raw) {
    const svg = new DOMParser().parseFromString(raw, 'text/html').querySelector('svg')
    svg.querySelectorAll('*').forEach((el) => { if (el.namespaceURI === XHTML_NS) el.removeAttribute('xmlns') })
    frame.sizeSvg(svg)
    return new XMLSerializer().serializeToString(svg)
}

describe('real diagrams stay as they were', () => {
    const fences = [...SAMPLE_MD.matchAll(/```mermaid\n([\s\S]*?)```/g)].map((m) => m[1])

    it.each([false, true])('every diagram of the sample comes out unchanged (htmlLabels %s)', async (htmlLabels) => {
        expect(fences.length).toBeGreaterThanOrEqual(8)
        const failed = []
        for (const source of fences) {
            const { msg, raw } = await drawReal(source, htmlLabels)
            if (msg.type === 'result') expect(msg.svg).toBe(plainXml(raw))
            else failed.push(`${source.split('\n')[0]}: ${msg.message.split('\n')[0]}`)
        }
        // Only the sample's deliberately broken diagram fails, and with Mermaid's own parse error.
        expect(failed).toEqual(['flowchart TD: Parse error on line 2:'])
    }, 60000)

    it('HTML labels keep their XHTML inside foreignObject', async () => {
        const { msg } = await drawReal('flowchart TD\n    A["first label"] --> B["second label"]\n', true)
        const doc = expectInert(msg)
        const labels = [...doc.getElementsByTagNameNS(SVG_NS, 'foreignObject')].map((fo) => fo.textContent)
        expect(labels).toEqual(expect.arrayContaining(['first label', 'second label']))
        expect(doc.getElementsByTagNameNS(XHTML_NS, 'div').length).toBeGreaterThan(0)
    })
})

describe('fail closed', () => {
    const HOSTILE = [
        ['a url() in <style>', SVG('<style>svg{background:url(https://attacker.invalid/a.png)}</style>')],
        ['an @import', SVG('<style>@import "https://attacker.invalid/a.css";</style>')],
        ['a url() in an attribute', SVG('<rect fill="url(https://attacker.invalid/a)"/>')],
        ['a prefixed script', SVG('<foo:script>1</foo:script>', `xmlns:foo="${XHTML_NS}"`)],
        ['a prefixed XLink href', SVG('<image foo:href="https://attacker.invalid/a"/>', `xmlns:foo="${XLINK_NS}"`)],
        ['an xml:base', SVG('<use href="#y"/>', 'xml:base="https://attacker.invalid/"')],
        ['an element inside <style>', SVG('<style>a{}<tspan>b</tspan></style>')],
        ['an on* handler', SVG('<rect onclick="x()"/>')],
        ['an element in another namespace', SVG('<m:math xmlns:m="http://www.w3.org/1998/Math/MathML"/>')],
        ['XHTML outside a foreignObject', SVG(`<h:img xmlns:h="${XHTML_NS}"/>`)],
        ['an animation that sets an address', SVG('<a href="#x"><set attributeName="href" to="https://attacker.invalid/a"/></a>')],
    ]

    it.each(HOSTILE)('refuses %s that the sanitiser left (the check is independent of it)', (_name, svg) => {
        expect(() => frame.finishSvg(svg, window, () => {})).toThrow(REFUSED)
    })

    it.each(HOSTILE)('the real sanitiser makes %s safe instead', (_name, svg) => {
        const out = frame.finishSvg(svg, window).svg
        expect(frame.findActive(opened(out).documentElement)).toEqual([])
    })

    it('refuses when a second sanitise pass would change the drawing', () => {
        let pass = 0
        const unstable = (root) => root.setAttribute('data-pass', String(++pass))
        expect(() => frame.finishSvg(SVG(''), window, unstable)).toThrow(REFUSED)
    })

    it('posts the refusal as an error, and the frame keeps serving', async () => {
        // An attribute with an unbound prefix: the HTML parse keeps it, and the XML parse rejects it.
        const post = vi.fn()
        const stop = frame.start({ mermaid: { initialize() {}, render: async (_id, text) => ({ svg: text }) }, post, doc: document })
        for (const [id, text] of [['bad', SVG('<rect foo:bar="1"/>')], ['good', SVG('')]]) {
            window.dispatchEvent(new MessageEvent('message', { data: { type: 'render', id, text, theme: 'default', htmlLabels: false }, source: window.parent }))
        }
        await vi.waitFor(() => expect(post.mock.calls.filter(([msg]) => msg.type !== 'ready')).toHaveLength(2))
        stop()
        const [bad, good] = post.mock.calls.map(([msg]) => msg).filter((msg) => msg.type !== 'ready')
        expect(bad).toEqual({ type: 'error', id: 'bad', message: REFUSED })
        expect(good).toMatchObject({ type: 'result', id: 'good' })
    })

    it('findActive finds nothing in a clean drawing', () => {
        const doc = opened(SVG('<style>.a{fill:url(#g)}</style><use href="#g"/>'))
        expect(frame.findActive(doc.documentElement)).toEqual([])
    })
})
