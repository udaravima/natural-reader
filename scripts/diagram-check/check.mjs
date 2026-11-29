#!/usr/bin/env node
// How often does a model's Mermaid parse? Sends a fixed set of diagram-worthy prompts through the app's own chat
// path (so the model sees the real system prompt, including the diagram rule), pulls every ```mermaid fence out of
// the replies, runs Mermaid's parser on each, and prints parsed / failed per model.
//
//   node scripts/diagram-check/check.mjs --base http://127.0.0.1:8000 --model local:gemma4:e4b [--token <pat>]
//
// Options: --timeout-s <n> per turn (default 900), --prompts <file> (default prompts.json next to this script),
// --only <id,id> to run some prompts, --show to print each failing fence, --keep to leave the chats in place.
//
// Needs a running backend. With sign-in on, pass a personal access token (--token, sent as a Bearer header). With
// AUTH_ENABLED=false on a loopback bind, no token is needed.
//
// What "parsed" means: mermaid.parse() accepted the text. It is a syntax check; it does not lay the diagram out,
// so a diagram that parses can still fail to draw (a layout error; and text over maxTextSize is swapped for a
// "Maximum text size exceeded" box at draw time, not rejected by parse). Run under jsdom with the same
// Mermaid build the app serves from /mermaid/ (node_modules/mermaid/dist/mermaid.min.js).

import { readFileSync } from 'node:fs'
import { JSDOM, VirtualConsole } from 'jsdom'

const HERE = new URL('.', import.meta.url)
const ROOT = new URL('../../', import.meta.url)

function parseArgs(argv) {
    const out = {}
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i]
        if (!a.startsWith('--')) throw new Error(`Unexpected argument: ${a}`)
        const key = a.slice(2)
        if (key === 'show' || key === 'keep') out[key] = true
        else out[key] = argv[++i]
    }
    return out
}

const args = parseArgs(process.argv.slice(2))
if (!args.base || !args.model) {
    console.error('Usage: node scripts/diagram-check/check.mjs --base <url> --model <id> [--token <t>] [--timeout-s <n>] [--only <ids>] [--show]')
    process.exit(2)
}
const base = args.base.replace(/\/+$/, '')
const timeoutMs = Number(args['timeout-s'] ?? 900) * 1000
const prompts = JSON.parse(readFileSync(args.prompts ?? new URL('prompts.json', HERE), 'utf8'))
    .filter((p) => !args.only || args.only.split(',').includes(p.id))

const headers = { 'Content-Type': 'application/json', Accept: 'text/event-stream' }
if (args.token) headers.Authorization = `Bearer ${args.token}`

// --- the parser: the app's Mermaid build, inside jsdom ---
function loadMermaid() {
    const virtualConsole = new VirtualConsole()
    virtualConsole.on('jsdomError', () => {})
    const dom = new JSDOM('<!doctype html><body></body>', { runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole })
    const script = dom.window.document.createElement('script')
    script.textContent = readFileSync(new URL('node_modules/mermaid/dist/mermaid.min.js', ROOT), 'utf8')
    dom.window.document.body.appendChild(script)
    const { mermaid } = dom.window
    // The frame's own limits. maxEdges is enforced while parsing, so too many edges fails here. maxTextSize is not:
    // Mermaid applies it in render(), so over-long text still parses (and is drawn as a one-box error).
    mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', maxTextSize: 50000, maxEdges: 500 })
    return mermaid
}

// --- one chat turn, read the way the app reads it (src/lib/chatStream.js, src/lib/chatEvents.js) ---
const dataOf = (frame) => frame.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5).replace(/^ /, '')).join('\n')

async function askModel(prompt, index) {
    const sessionId = `s-diagram-check-${Date.now()}-${index}`
    const body = {
        message: { content: prompt },
        model: args.model,
        settings: {},
        context: {},
        session: { pins: [] },
    }
    const res = await fetch(`${base}/v1/chat/sessions/${encodeURIComponent(sessionId)}/turns`, {
        method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    })
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
    let text = ''
    let buf = ''
    const decoder = new TextDecoder()
    for await (const chunk of res.body) {
        buf += decoder.decode(chunk, { stream: true }).replace(/\r\n/g, '\n')
        let cut
        while ((cut = buf.indexOf('\n\n')) !== -1) {
            const data = dataOf(buf.slice(0, cut))
            buf = buf.slice(cut + 2)
            if (!data) continue
            if (data === '[DONE]') return { sessionId, text }
            let ev
            try { ev = JSON.parse(data) } catch { continue }
            if (ev.type === 'text-start' && text) text += '\n\n'
            else if (ev.type === 'text-delta') text += ev.delta || ''
            else if (ev.type === 'error') throw new Error(`${ev.code || 'error'}: ${ev.message || ''}`)
        }
    }
    return { sessionId, text }
}

async function deleteChat(sessionId) {
    try { await fetch(`${base}/v1/chat/sessions/${encodeURIComponent(sessionId)}`, { method: 'DELETE', headers }) } catch { /* best effort */ }
}

// A fence the way Markdown reads it: three or more backticks (or tildes), `mermaid` as the first word of the info
// string, closed by at least as many of the same character.
function mermaidFences(markdown) {
    const fences = []
    const re = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*mermaid\b[^\n]*\n([\s\S]*?)(?:^[ \t]{0,3}\1[`~]*[ \t]*$|(?![\s\S]))/gm
    for (const m of markdown.matchAll(re)) fences.push(m[2].replace(/\n$/, ''))
    return fences
}

const firstLine = (e) => String(e?.message ?? e).split('\n').map((s) => s.trim()).find(Boolean) ?? 'unknown error'

const mermaid = loadMermaid()
const failures = []
let fenceCount = 0
let parsed = 0
let answered = 0
const problems = []

for (const [i, p] of prompts.entries()) {
    process.stderr.write(`[${i + 1}/${prompts.length}] ${p.id} ... `)
    const t0 = Date.now()
    let reply
    try {
        reply = await askModel(p.text, i)
    } catch (e) {
        process.stderr.write(`turn failed (${firstLine(e)})\n`)
        problems.push(`${p.id}: ${firstLine(e)}`)
        continue
    }
    answered++
    const fences = mermaidFences(reply.text)
    let ok = 0
    for (const source of fences) {
        fenceCount++
        try {
            await mermaid.parse(source)
            parsed++
            ok++
        } catch (e) {
            failures.push({ prompt: p.id, error: firstLine(e), source })
        }
    }
    process.stderr.write(`${fences.length} fence(s), ${ok} parsed, ${Math.round((Date.now() - t0) / 1000)} s\n`)
    if (!args.keep) await deleteChat(reply.sessionId)
}

const failed = fenceCount - parsed
console.log('')
console.log(`model    ${args.model}`)
console.log(`prompts  ${prompts.length} (${answered} answered)`)
console.log(`fences   ${fenceCount}`)
console.log(`parsed   ${parsed}${fenceCount ? ` (${Math.round((100 * parsed) / fenceCount)}%)` : ''}`)
console.log(`failed   ${failed}`)
for (const f of failures) {
    console.log(`  - ${f.prompt}: ${f.error}`)
    if (args.show) console.log(f.source.split('\n').map((l) => `      | ${l}`).join('\n'))
}
for (const p of problems) console.log(`  ! turn not answered: ${p}`)
// A run where a turn failed or nothing came back is not a clean measurement.
process.exit(answered === prompts.length && fenceCount > 0 ? 0 : 1)
