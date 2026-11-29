// The diagram renderer frame's script, for `<iframe sandbox="allow-scripts" src="/mermaid/frame.html">`. The page
// sends diagram text; this draws it with Mermaid and sends the SVG back as a string, which the app shows only as an
// <img> from a blob: URL. Two things bound what a Mermaid bug could reach from here:
// - the CSP in frame.html: only our two script files load, nothing from the network;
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

    function buildConfig({ theme, htmlLabels }) {
        return {
            startOnLoad: false,
            securityLevel: 'strict',
            theme,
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

    // Mermaid's string is HTML serialisation (`<br>`, `&nbsp;`), which an image/svg+xml document rejects. Parse it
    // the way it was written and serialise it as XML. A parsed document is inert: it runs no script, loads nothing.
    function finishSvg(svgText, win) {
        const svgEl = new win.DOMParser().parseFromString(String(svgText), 'text/html').querySelector('svg')
        if (!svgEl) throw new Error('The drawing came back empty.')
        // The HTML parser keeps `xmlns` on HTML elements (HTML labels' <div>s) as a plain attribute, which the
        // serializer can write a second time beside its own declaration: an XML error, so a broken image.
        svgEl.querySelectorAll('*').forEach((el) => {
            if (el.namespaceURI === XHTML_NS) el.removeAttribute('xmlns')
        })
        const size = sizeSvg(svgEl)
        return { svg: new win.XMLSerializer().serializeToString(svgEl), ...size }
    }

    function readRequest(data) {
        if (!data || typeof data !== 'object' || data.type !== 'render') return null
        const { id, text, theme, htmlLabels } = data
        if (typeof id !== 'string' || typeof text !== 'string') return null
        if (!THEMES.includes(theme) || typeof htmlLabels !== 'boolean') return null
        return { id, text, theme, htmlLabels }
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

    globalThis.__nrMermaidFrame = { SECURE_KEYS, buildConfig, sizeSvg, start }

    // `origin` is the string 'null' only for an opaque origin. Anything else, including a browser that doesn't
    // report one, refuses: the page then sees no `ready` and times out, rather than the frame silently losing its
    // isolation.
    if (globalThis.mermaid && globalThis.origin === 'null') {
        // Target '*': the page's origin can't be named from an opaque one. Replies carry only drawings of the text
        // the page sent.
        start({ mermaid: globalThis.mermaid, post: (msg) => window.parent.postMessage(msg, '*'), doc: document })
    }
})()
