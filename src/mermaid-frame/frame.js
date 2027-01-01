// The diagram renderer frame's script, for `<iframe sandbox="allow-scripts" src="/mermaid/frame-<hash>.html">`. The page
// sends diagram text; this draws it with Mermaid and sends the SVG back as a string, which the app shows only as an
// <img> from a blob: URL. An SVG someone wrote (`kind: 'svg'`) takes the same way out, without Mermaid. Two things bound what a Mermaid bug could reach from here:
// - the CSP in frame.html: only scripts from this app's own origin load (CSP 'self'), nothing from the network;
// - the opaque origin the sandbox gives the frame, which can't reach the app's cookies, storage or DOM. This script
//   enforces that one itself: it starts only when its origin is opaque ('null'). Framed without the sandbox (any
//   site can frame this URL; a meta tag can't set frame-ancestors) or with allow-same-origin, it would run in the
//   app's origin, so it never starts there: no `ready`, no listener, nothing drawn.
//
// A classic script with no imports. It shares the frame's global scope with mermaid-<version>.min.js, so
// everything stays inside this function and only `globalThis.__nrMermaidFrame` is exposed (the tests use it).
(() => {
    'use strict'

    // Keys a diagram's own `%%{init}%%` directive or front-matter `config` may not change. Mermaid locks only the
    // first 6. Its CSS check only balances braces, so themeCSS, fontFamily and themeVariables could carry a url(),
    // and the theme and label style are the app's to choose. Mermaid applies this list at every depth of a
    // directive, so `{"flowchart": {"htmlLabels": true}}` is dropped by 'htmlLabels' alone.
    const SECURE_KEYS = Object.freeze([
        'secure', 'securityLevel', 'startOnLoad', 'maxTextSize', 'suppressErrorRendering', 'maxEdges',
        'theme', 'themeVariables', 'themeCSS', 'fontFamily', 'altFontFamily', 'darkMode', 'htmlLabels',
    ])
    // Mermaid's own default, which its label measurements are tuned for. The browser showing the drawing as an
    // image resolves the same installed fonts the frame measured with.
    const FONT_FAMILY = '"trebuchet ms", verdana, arial, sans-serif'
    const THEMES = ['default', 'dark']
    const MESSAGE_LIMIT = 500
    const XHTML_NS = 'http://www.w3.org/1999/xhtml'
    // Laid out but unseen. Label measurement breaks in an undisplayed document, so never display:none.
    const STAGE_STYLE = 'position:fixed; left:-10000px; top:0; width:1200px; visibility:hidden'

    // Mermaid 12.4.0's themes draw an edge label's background box at half opacity (`.edgeLabel rect`, state
    // diagrams' `.edgeLabel .label rect`, HTML labels' `.labelBkg`), so with plain labels the edge line shows through
    // the text like a strike-through. Diagram authors can't change it (themeCSS is locked), so the frame's own base
    // config makes the box opaque, in the colour each theme already uses for it. `!important` beats Mermaid's own
    // rules, whatever their specificity. The site config may set themeCSS; `secure` only stops a diagram's directive.
    const EDGE_LABEL_COLOUR = Object.freeze({ default: '#e8e8e8', dark: '#585858' })
    function edgeLabelCss(theme) {
        const colour = EDGE_LABEL_COLOUR[theme]
        return '.edgeLabel rect, .edgeLabel .label rect, .edgeLabel[data-look="neo"] rect ' +
            `{ opacity:1 !important; fill:${colour} !important; background-color:${colour} !important; } ` +
            `.labelBkg { background-color:${colour} !important; }`
    }

    function buildConfig({ theme, htmlLabels }) {
        return {
            startOnLoad: false,
            securityLevel: 'strict',
            theme,
            themeCSS: edgeLabelCss(theme),
            fontFamily: FONT_FAMILY,
            maxTextSize: 50000,
            maxEdges: 500,
            // A failed parse throws without first drawing Mermaid's error picture: the page shows the message.
            suppressErrorRendering: true,
            // Most diagrams read the top-level value; some flowchart shapes and subgraphs read flowchart's.
            htmlLabels,
            flowchart: { htmlLabels },
            secure: [...SECURE_KEYS],
        }
    }

    // An <svg width="100%"> shown as an image gets the browser's default 300×150, so give it its drawn size.
    function sizeSvg(svgEl) {
        const box = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
        const [, , width, height] = box
        const usable = (n) => Number.isFinite(n) && n > 0
        if (box.length !== 4 || !usable(width) || !usable(height)) {
            throw new Error('The drawing came back without a size.')
        }
        svgEl.setAttribute('width', String(width))
        svgEl.setAttribute('height', String(height))
        return { width, height }
    }

    // An SVG someone wrote. Its own width and height count first, then its viewBox; an icon is drawn large enough to see.
    // A viewBox always stays behind, so a narrow page scales the drawing instead of cutting it.
    const ICON_SIDE = 240
    const TOO_SMALL = 120 // a longer side under this, asked for by the drawing itself, is an icon's
    function sizeWritten(svgEl) {
        const usable = (n) => Number.isFinite(n) && n > 0
        const length = (name) => {
            const [, n] = /^\s*([\d.]+)(?:px)?\s*$/i.exec(svgEl.getAttribute(name) || '') || []
            return usable(Number(n)) ? Number(n) : null
        }
        const box = (svgEl.getAttribute('viewBox') || '').trim().split(/[\s,]+/).map(Number)
        const hasBox = box.length === 4 && box.every(Number.isFinite) && usable(box[2]) && usable(box[3])
        const ratio = hasBox ? box[2] / box[3] : 2 // the browser's own 300x150 when nothing says otherwise
        let width = length('width')
        let height = length('height')
        const seen = width === null && height === null ? ICON_SIDE : TOO_SMALL
        if (width === null && height === null && hasBox) [width, height] = [box[2], box[3]]
        width ??= height === null ? 300 : height * ratio
        height ??= width / ratio
        if (!hasBox) svgEl.setAttribute('viewBox', `0 0 ${width} ${height}`)
        const side = Math.max(width, height)
        if (side < seen) [width, height] = [(width * ICON_SIDE) / side, (height * ICON_SIDE) / side]
        svgEl.setAttribute('width', String(width))
        svgEl.setAttribute('height', String(height))
        // A size in its own style would win over these inside the picture.
        for (const name of ['width', 'height', 'min-width', 'min-height', 'max-width', 'max-height']) svgEl.style.removeProperty(name)
        return { width, height }
    }

    // Whether the drawing brings its own background: one on its root, or a shape at its start that covers it. One that
    // doesn't is usually black on nothing, which a dark page swallows, so the page then puts a light sheet behind it.
    function coversItself(svgEl) {
        if (/background/i.test(svgEl.getAttribute('style') || '')) return true
        const [left, top, width, height] = svgEl.getAttribute('viewBox').trim().split(/[\s,]+/).map(Number)
        const covers = (rect) => {
            const read = (name, whole) => {
                const value = rect.getAttribute(name) || '0'
                return value.trim().endsWith('%') ? (parseFloat(value) / 100) * whole : parseFloat(value)
            }
            const fill = `${rect.getAttribute('fill') || ''} ${rect.getAttribute('style') || ''}`
            return !/none|transparent/i.test(fill) && read('width', width) >= width * 0.95 && read('height', height) >= height * 0.95
                && read('x', width) <= left + width * 0.05 && read('y', height) <= top + height * 0.05
        }
        return [...svgEl.querySelectorAll('rect')].slice(0, 3).some((rect) => !rect.closest('defs, [transform]') && covers(rect))
    }

    // `<use>` can repeat what it points at, which can hold more of them: a few lines grow into billions of shapes, and
    // the picture is drawn on the page's own thread, where no timeout reaches. So the shapes are counted first.
    const MAX_SHAPES = 50000
    const TOO_LARGE = 'The drawing is too large to show.'
    function refuseTooMany(root) {
        const byId = new Map()
        const all = [root, ...root.querySelectorAll('*')]
        for (const el of all) if (el.id && !byId.has(el.id)) byId.set(el.id, el)
        // What a <use> repeats, found as the browser finds it. The browser also follows a name written in % codes or
        // broken up by tabs and line ends: no real drawing does that, and its copies would go uncounted.
        const repeated = (use) => {
            const href = use.getAttribute('href') || use.getAttributeNS(XLINK_NS, 'href') || ''
            let end = href.length
            while (end > 0 && href.charCodeAt(end - 1) <= 0x20) end -= 1
            const name = href.slice(href.indexOf('#') + 1, end)
            if (/[%\t\n\r]/.test(name)) throw new Error(REFUSAL)
            return byId.get(name)
        }
        const counts = new Map()
        // Children come after their parents in `all`, so from the end each element's children are counted before it.
        const count = (el, path) => {
            if (counts.has(el)) return counts.get(el)
            if (path.has(el)) throw new Error(REFUSAL) // parts that repeat each other: an error in SVG, and no true count
            if (path.size > 500) throw new Error(TOO_LARGE)
            path.add(el)
            let total = 1
            for (const child of el.children) total += count(child, path)
            if (el.localName === 'use') {
                const target = repeated(el)
                if (target) total += count(target, path)
            }
            path.delete(el)
            counts.set(el, total)
            return total
        }
        for (const el of all.reverse()) count(el, new Set())
        if (counts.get(root) > MAX_SHAPES) throw new Error(TOO_LARGE)
    }

    // ---- Making the drawing inert --------------------------------------------------------------------------------
    // The page shows a drawing only as an <img>, which loads and runs nothing. But its blob: URL carries the app's own
    // origin, and a person can open it as a page ("Open image in new tab"): then the SVG runs as a same-origin
    // document, outside the image wall. So the drawing is made inert here, before it leaves the frame. Mermaid's
    // strict mode and the locked keys don't cover style statements in state, class and block diagrams (`classDef`,
    // `style`): their url() goes straight into the drawing. Only same-document references survive: `#id`.
    //
    // The rules run on the parse the opened page makes (image/svg+xml) and match by namespace and local name. The HTML
    // parse can't be trusted for that: it keeps `<foo:script>` and `foo:href` as plain names, which the XML parse then
    // binds to a namespace. What leaves is parsed once more and checked again (`findActive`, on a second parse), and a drawing
    // that fails the check is refused, not posted.
    const SVG_NS = 'http://www.w3.org/2000/svg'
    const XLINK_NS = 'http://www.w3.org/1999/xlink'
    const XMLNS_NS = 'http://www.w3.org/2000/xmlns/'
    const XML_NS = 'http://www.w3.org/XML/1998/namespace'
    const REFUSAL = 'This diagram could not be made safe to show.'
    const REFUSED_DRAWING = "This drawing can't be shown: its code is broken or not safe."
    const NODE = Object.freeze({ ELEMENT: 1, TEXT: 3, CDATA: 4, PROCESSING_INSTRUCTION: 7, COMMENT: 8 })
    // Elements that load or run something, in any namespace; and `template`, whose children the XML parser keeps in a
    // separate `content`, out of reach of a walk over the tree.
    const DROP_ELEMENTS = new Set(['script', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'portal', 'link', 'meta', 'base', 'template'])
    // These set another attribute over time; one aimed at an address or a handler is dropped.
    const ANIMATION_ELEMENTS = new Set(['set', 'animate', 'animatecolor', 'animatemotion', 'animatetransform'])
    // Attributes that fetch on HTML labels' elements. `href` has its own rule, in every namespace.
    const DROP_ATTRIBUTES = new Set(['src', 'srcset', 'srcdoc', 'poster', 'action', 'formaction', 'background', 'ping', 'imagesrcset', 'attributionsrc'])
    // A url() naming a part of this same drawing, quoted or not: Mermaid's markers, gradients, clip paths. Anything
    // else inside, `/*` included, makes it an address. Whitespace is CSS's own, not JavaScript's wider \s.
    const FRAGMENT_URL_SOURCE = 'url\\([ \\t\\n\\r\\f]*(["\']?)#[\\w.:\\-\\u00a0-\\uffff]*\\1[ \\t\\n\\r\\f]*\\)'
    const FRAGMENT_URL = new RegExp(`^${FRAGMENT_URL_SOURCE}`, 'i')

    // A CSS escape (`\68`, `\000068 `, `\r`) stands for one character. `url(\68ttps://…)` is a valid address.
    const CSS_ESCAPE = /\\([0-9a-fA-F]{1,6})[ \t\n\r\f]?|\\([^\n\r\f0-9a-fA-F])/g
    function decodeEscape(match, hex, plain) {
        let char = plain
        if (hex) {
            const code = parseInt(hex, 16)
            const valid = code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)
            char = valid ? String.fromCodePoint(code) : '\ufffd'
        }
        // A quote or backslash stays escaped, so the text keeps its meaning; so do characters that aren't printable.
        return /["'\\]/.test(char) || char < ' ' || char === '\u007f' ? match : char
    }

    // CSS, wherever it sits (a <style>'s text, a `style` or presentation attribute, an animation's `to`), with every
    // way to fetch taken out: a url() that isn't a fragment, @import, and the other address-taking functions. It works
    // on the escape-decoded text and returns that text, so what the browser gets is exactly what was examined.
    // Comments and strings are not skipped: a pattern can't tell where they end the way the browser does (`"#a/*"` is
    // a string to the browser, a comment opener to a pattern), and a `url(` removed from inside one is harmless.
    const CSS_URL = /url\([ \t\n\r\f]*(?:"[^"\\\n\r\f]*(?:"[ \t\n\r\f]*\)|$)|'[^'\\\n\r\f]*(?:'[ \t\n\r\f]*\)|$)|[^ \t\n\r\f"'()\\]*[ \t\n\r\f]*(?:\)|$))/gi
    const CSS_ADDRESS_FUNCTION = /(?:-[a-z]+-)?(?:image-set|cross-fade|image|src|expression)\((?:"[^"\\\n\r\f]*"|'[^'\\\n\r\f]*'|[^()"'\\])*(?:\)|$)/gi
    const CSS_IMPORT = /@import(?:"[^"\\\n\r\f]*"|'[^'\\\n\r\f]*'|[^;{}"'\\])*;?/gi
    // What the passes above couldn't take out whole (a string with an escape or a line break, nested parentheses), or
    // what a removal joined up (`ur@import…;l(`): the name alone is broken, so the browser sees an unknown function
    // or at-rule. A fragment url() stays.
    const CSS_NAME = new RegExp(`${FRAGMENT_URL_SOURCE}|url\\(|(?:image-set|cross-fade|image|src|expression)\\(|@import`, 'gi')

    function cleanCss(text) {
        return text.replace(CSS_ESCAPE, decodeEscape)
            .replace(CSS_URL, (match) => (FRAGMENT_URL.test(match) ? match : 'none'))
            .replace(CSS_ADDRESS_FUNCTION, 'none')
            .replace(CSS_IMPORT, '')
            .replace(CSS_NAME, (match) => (FRAGMENT_URL.test(match) ? match : match[0] === '@' ? '@none' : 'none('))
    }

    // A URL that stays in this document: a `#` after what a URL parser strips (spaces and control characters).
    function isFragment(value) {
        let i = 0
        while (i < value.length && value.charCodeAt(i) <= 0x20) i += 1
        return value[i] === '#'
    }

    function aimsAtAddress(el) {
        if (!ANIMATION_ELEMENTS.has(el.localName.toLowerCase())) return false
        const target = (el.getAttribute('attributeName') || '').trim().toLowerCase()
        const local = target.slice(target.lastIndexOf(':') + 1)
        return target.includes('href') || local.startsWith('on') || DROP_ATTRIBUTES.has(local)
    }

    // SVG anywhere; HTML (XHTML) only inside a <foreignObject>, where HTML labels live; nothing else.
    function keepsElement(el, inForeignObject) {
        if (DROP_ELEMENTS.has(el.localName.toLowerCase()) || aimsAtAddress(el)) return false
        return el.namespaceURI === SVG_NS || (el.namespaceURI === XHTML_NS && inForeignObject)
    }

    // `xml:space` is the one attribute kept from the XML namespace: Mermaid writes it on text that keeps its runs of
    // spaces (a gitGraph branch name), and it addresses nothing. Every other one (`xml:base`) stays dropped.
    const isXmlSpace = (attr) => attr.namespaceURI === XML_NS && attr.localName === 'space'

    function keepsAttribute(attr) {
        const ns = attr.namespaceURI
        const name = attr.localName.toLowerCase()
        if (ns === XMLNS_NS || isXmlSpace(attr)) return true
        if (ns !== null && ns !== XLINK_NS) return false // xml:base, and every other namespace
        if (name.startsWith('on') || DROP_ATTRIBUTES.has(name)) return false
        return name !== 'href' || isFragment(attr.value)
    }

    // What a browser builds a stylesheet from: the style element's own text, not its descendants' (`u<tspan/>rl(`).
    const ownText = (el) => [...el.childNodes]
        .filter((node) => node.nodeType === NODE.TEXT || node.nodeType === NODE.CDATA)
        .map((node) => node.data).join('')

    // Removes from a parsed image/svg+xml drawing everything that could load or run something: scripts and their
    // relatives in any namespace, anything outside SVG and foreignObject's HTML, handlers, links and addresses that
    // aren't `#fragment`s, xml:base, and CSS addresses and imports. Each <style> becomes one text node.
    // What a diagram needs stays: `url(#marker)`, gradients, clip paths, `<use href="#x">`.
    function makeInert(root) {
        const stack = [{ el: root, inForeignObject: false }]
        while (stack.length) {
            const { el, inForeignObject } = stack.pop()
            for (const attr of [...el.attributes]) {
                if (!keepsAttribute(attr)) el.removeAttributeNode(attr)
                else if (attr.namespaceURI !== XMLNS_NS && /[(@\\]/.test(attr.value)) attr.value = cleanCss(attr.value)
            }
            if (el.localName.toLowerCase() === 'style') {
                el.replaceChildren(el.ownerDocument.createTextNode(cleanCss(ownText(el))))
                continue
            }
            const inside = inForeignObject || (el.namespaceURI === SVG_NS && el.localName === 'foreignObject')
            for (const child of [...el.childNodes]) {
                if (child.nodeType === NODE.PROCESSING_INSTRUCTION) child.remove()
                else if (child.nodeType !== NODE.ELEMENT) continue
                else if (keepsElement(child, inside)) stack.push({ el: child, inForeignObject: inside })
                else child.remove()
            }
        }
        return root
    }

    // ---- The check, a second look at what makeInert left ----------------------------------------------------------
    // It shares makeInert's name lists, its escape decoder and its fragment pattern. What is independent is the second
    // parse of the text that leaves, and the second pass that must change nothing.
    // True when CSS text could still fetch: judged on its decoded text, with nothing skipped.
    const FRAGMENT_URL_AT = new RegExp(FRAGMENT_URL_SOURCE, 'iy')
    function cssFetches(text) {
        const flat = text.replace(CSS_ESCAPE, decodeEscape)
        for (const match of flat.matchAll(/url\(|image-set\(|cross-fade\(|image\(|src\(|expression\(|@import/gi)) {
            FRAGMENT_URL_AT.lastIndex = match.index
            if (match[0].toLowerCase() !== 'url(' || !FRAGMENT_URL_AT.test(flat)) return true
        }
        return false
    }

    function attributeFindings(el) {
        const found = []
        for (const attr of el.attributes) {
            const ns = attr.namespaceURI
            const name = attr.localName.toLowerCase()
            const what = `${el.localName} ${attr.name}`
            if (ns === XMLNS_NS || isXmlSpace(attr)) continue
            if (ns !== null && ns !== XLINK_NS) found.push(`${what}: namespace ${ns}`)
            else if (name.startsWith('on') || DROP_ATTRIBUTES.has(name)) found.push(`${what}: loads or runs`)
            else if (name === 'href' && !/^[\t\n\r ]*#/.test(attr.value)) found.push(`${what}: not a #fragment`)
            else if (cssFetches(attr.value)) found.push(`${what}: CSS address`)
        }
        return found
    }

    function elementFindings(el) {
        const name = el.localName.toLowerCase()
        const found = []
        if (el.namespaceURI !== SVG_NS && el.namespaceURI !== XHTML_NS) found.push(`<${el.localName}> in ${el.namespaceURI}`)
        if (el.namespaceURI === XHTML_NS) {
            let up = el.parentNode
            while (up && !(up.namespaceURI === SVG_NS && up.localName === 'foreignObject')) up = up.parentNode
            if (!up) found.push(`<${el.localName}>: HTML outside a foreignObject`)
        }
        if (DROP_ELEMENTS.has(name)) found.push(`<${el.localName}>: loads or runs`)
        if (ANIMATION_ELEMENTS.has(name)) {
            const target = String(el.getAttribute('attributeName')).toLowerCase()
            if (/href|(^|:)on/.test(target) || [...DROP_ATTRIBUTES].some((attr) => target.endsWith(attr))) {
                found.push(`<${el.localName}> sets ${target}`)
            }
        }
        if (name === 'style') {
            const kinds = [...el.childNodes].map((node) => node.nodeType)
            if (kinds.some((kind) => ![NODE.TEXT, NODE.CDATA, NODE.COMMENT].includes(kind))) found.push('<style> holds markup')
            if (cssFetches(ownText(el))) found.push('<style>: CSS address')
        }
        return found
    }

    // Everything the rules forbid that is still in a parsed drawing, one line each; [] means inert. It walks a fresh
    // parse of the posted text, so what the sanitising walk missed or changed shows up here.
    function findActive(root) {
        const found = []
        if (root.namespaceURI !== SVG_NS || root.localName !== 'svg') found.push(`root <${root.localName}>`)
        const nodes = [root.ownerDocument]
        while (nodes.length) {
            const node = nodes.pop()
            if (node.nodeType === NODE.PROCESSING_INSTRUCTION) found.push(`<?${node.target}?>`)
            if (node.nodeType === NODE.ELEMENT) found.push(...elementFindings(node), ...attributeFindings(node))
            for (const child of node.childNodes) nodes.push(child)
        }
        return found
    }

    // Parses `text` as an opened blob: page does. Anything but a well-formed SVG document is refused.
    function parseSvgDocument(text, win) {
        const doc = new win.DOMParser().parseFromString(text, 'image/svg+xml')
        const root = doc.documentElement
        const broken = doc.getElementsByTagNameNS('*', 'parsererror').length > 0
        if (broken || !root || root.namespaceURI !== SVG_NS || root.localName !== 'svg') throw new Error(REFUSAL)
        return root
    }

    // Mermaid's string is HTML serialisation (`<br>`, `&nbsp;`), which an image/svg+xml document rejects. Parse it the
    // way it was written and serialise it as XML. Then make inert the parse an opened page makes of that XML, and fail
    // closed: the text that leaves is parsed again, checked, and given a second pass that must change nothing.
    // `sanitize` is makeInert; the tests pass others to reach the refusals.
    // `written`: someone's own SVG, not Mermaid's. The HTML parser suits it too: it needs no xmlns, and forgives an `&`.
    function finishSvg(svgText, win, sanitize = makeInert, written = false) {
        const svgEl = new win.DOMParser().parseFromString(String(svgText), 'text/html').querySelector('svg')
        if (!svgEl) throw new Error(written ? 'There is no drawing in this block.' : 'The drawing came back empty.')
        // The HTML parser keeps `xmlns` on HTML elements (HTML labels' <div>s) as a plain attribute, which the
        // serializer can write a second time beside its own declaration: an XML error, so a broken image.
        svgEl.querySelectorAll('*').forEach((el) => {
            if (el.namespaceURI === XHTML_NS) el.removeAttribute('xmlns')
        })
        const size = written ? sizeWritten(svgEl) : sizeSvg(svgEl)
        const serializer = new win.XMLSerializer()
        const root = parseSvgDocument(serializer.serializeToString(svgEl), win)
        sanitize(root)
        const svg = serializer.serializeToString(root)
        const check = parseSvgDocument(svg, win)
        if (findActive(check).length > 0) throw new Error(REFUSAL)
        sanitize(check)
        if (serializer.serializeToString(check) !== svg) throw new Error(REFUSAL)
        if (!written) return { svg, ...size }
        refuseTooMany(check)
        return { svg, ...size, covered: coversItself(check) }
    }

    function readRequest(data) {
        if (!data || typeof data !== 'object' || data.type !== 'render') return null
        const { id, text, theme, htmlLabels, kind = 'mermaid' } = data
        if (typeof id !== 'string' || typeof text !== 'string') return null
        if (kind === 'svg') return { id, text, kind }
        if (kind !== 'mermaid') return null
        if (!THEMES.includes(theme) || typeof htmlLabels !== 'boolean') return null
        return { id, text, kind, theme, htmlLabels }
    }

    function errorText(err) {
        const text = err && typeof err.message === 'string' ? err.message : typeof err === 'string' ? err : ''
        return (text || 'The diagram could not be drawn.').slice(0, MESSAGE_LIMIT)
    }

    let stop = null

    // `post` sends one message to the page. Returns a function that stops listening; calling `start` again
    // before that returns the same function and changes nothing.
    function start({ mermaid, post, doc }) {
        if (stop) return stop
        const win = doc.defaultView
        const stage = doc.createElement('div')
        stage.setAttribute('style', STAGE_STYLE)
        stage.setAttribute('aria-hidden', 'true')
        doc.body.appendChild(stage)

        let mode = { theme: 'default', htmlLabels: false }
        mermaid.initialize(buildConfig(mode))
        let count = 0
        let queue = Promise.resolve()

        async function draw(req) {
            if (req.kind === 'svg') {
                try {
                    post({ type: 'result', id: req.id, ...finishSvg(req.text, win, makeInert, true) })
                } catch (err) {
                    const message = errorText(err)
                    post({ type: 'error', id: req.id, message: message === REFUSAL ? REFUSED_DRAWING : message })
                }
                return
            }
            count += 1
            const renderId = `nrd-${count}`
            try {
                if (req.theme !== mode.theme || req.htmlLabels !== mode.htmlLabels) {
                    mermaid.initialize(buildConfig(req))
                    mode = { theme: req.theme, htmlLabels: req.htmlLabels }
                }
                const { svg } = await mermaid.render(renderId, req.text, stage)
                post({ type: 'result', id: req.id, ...finishSvg(svg, win) })
            } catch (err) {
                post({ type: 'error', id: req.id, message: errorText(err) })
            } finally {
                // A failed render can leave its drawing or wrapper behind, inside the stage or in the body.
                doc.querySelectorAll(`[id="${renderId}"], [id="d${renderId}"]`).forEach((node) => node.remove())
            }
        }

        // Only the page that holds this frame may ask it to draw, not another frame on that page. Its origin
        // can't be checked (this frame's is opaque), so the check is on the sending window.
        const onMessage = (event) => {
            if (event.source !== win.parent) return
            const req = readRequest(event.data)
            if (!req) return
            // One render at a time: concurrent renders interfere. A reply that fails to post must not stall the
            // queue; the page's own timeout covers that request.
            queue = queue.then(() => draw(req)).catch(() => {})
        }
        win.addEventListener('message', onMessage)
        post({ type: 'ready' })

        stop = () => {
            win.removeEventListener('message', onMessage)
            stage.remove()
            stop = null
        }
        return stop
    }

    globalThis.__nrMermaidFrame = { SECURE_KEYS, buildConfig, sizeSvg, sizeWritten, makeInert, findActive, finishSvg, start }

    // `origin` is the string 'null' only for an opaque origin. Anything else, including a browser that doesn't
    // report one, refuses: the page then sees no `ready` and times out, rather than the frame silently losing its
    // isolation.
    if (globalThis.mermaid && globalThis.origin === 'null') {
        // Target '*': the page's origin can't be named from an opaque one. Replies carry only drawings of the text
        // the page sent.
        start({ mermaid: globalThis.mermaid, post: (msg) => window.parent.postMessage(msg, '*'), doc: document })
    }
})()
