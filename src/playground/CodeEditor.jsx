import { useLayoutEffect, useRef, useState } from 'react'
import { basicSetup } from 'codemirror'
import { python } from '@codemirror/lang-python'
import { Decoration, EditorView, keymap } from '@codemirror/view'
import { EditorState, Compartment, StateEffect, StateField, Transaction } from '@codemirror/state'
import { indentWithTab, isolateHistory } from '@codemirror/commands'
import { HighlightStyle, syntaxHighlighting, indentUnit } from '@codemirror/language'
import { tags } from '@lezer/highlight'

const markStep = StateEffect.define()
const marker = Decoration.line({attributes: {class: 'cm-recorded-line'}})
const highlight = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    if (transaction.docChanged) return Decoration.none
    const effect = transaction.effects.find(item => item.is(markStep))
    if (!effect) return value
    return effect.value == null ? Decoration.none : Decoration.set([marker.range(effect.value)])
  },
  provide: field => EditorView.decorations.from(field),
})
const lock = new Compartment()
const colors = HighlightStyle.define([
  { tag: tags.keyword, color: 'var(--keyword)', fontWeight: '600' },
  { tag: [tags.string, tags.regexp], color: 'var(--literal)' },
  { tag: [tags.number, tags.bool, tags.function(tags.variableName)], color: 'var(--symbol)' },
  { tag: tags.comment, fontStyle: 'italic', color: 'var(--comment)' },
])
const style = EditorView.theme({
  '&': { height: '100%', background: 'transparent', color: 'inherit' },
  '.cm-scroller': { fontFamily: 'ui-monospace, monospace', lineHeight: '1.65' },
  '.cm-recorded-line': { backgroundColor: '#e6a62333', boxShadow: 'inset 3px 0 #e6a623' },
  '.cm-content': { caretColor: 'currentColor' },
  '.cm-gutters, .cm-panels': { color: 'inherit', background: 'transparent', borderColor: '#8885' },
  '.cm-activeLine, .cm-activeLineGutter': { background: '#729bc31a' },
  '&.cm-focused .cm-selectionBackground, .cm-selectionBackground': { background: '#608dd85c' },
  '.cm-search input': { color: 'inherit', background: 'transparent' },
})

export default function CodeEditor({ code, onEdit, busy, summary, traceLine, theme }) {
  const host = useRef(null)
  const initial = useRef(code)
  const view = useRef(null)
  const worker = useRef(null)
  const [position, setPosition] = useState('Ln 1, Col 1')
  const [message, setMessage] = useState('')
  const line = Number(summary?.match(/ on line (\d+)$/)?.[1])
  useLayoutEffect(() => {
    const editor = new EditorView({
      parent: host.current, doc: initial.current,
      extensions: [
        basicSetup, python(), indentUnit.of('    '), keymap.of([indentWithTab]),
        highlight, lock.of([]), style, syntaxHighlighting(colors),
        EditorView.contentAttributes.of({ 'aria-label': 'Python working copy' }),
        EditorView.updateListener.of(update => {
          if (update.docChanged) {
            setMessage('')
            onEdit(update.state.doc.toString())
          }
          if (update.selectionSet || update.docChanged) {
            const head = update.state.selection.main.head
            const row = update.state.doc.lineAt(head)
            setPosition('Ln ' + row.number + ', Col ' + (head - row.from + 1))
          }
        }),
      ],
    })
    view.current = editor
    return () => { editor.destroy(); worker.current?.terminate() }
  }, [onEdit])
  useLayoutEffect(() => {
    const editor = view.current
    editor.dispatch({effects: lock.reconfigure([
      EditorState.readOnly.of(busy), EditorView.editable.of(!busy),
    ])})
    if (editor.state.doc.toString() !== code.replace(/\r\n?/g, '\n')) {
      editor.dispatch({changes: {from: 0, to: editor.state.doc.length, insert: code}})
    }
  }, [busy, code])

  useLayoutEffect(() => {
    const editor = view.current
    const row = traceLine && traceLine <= editor.state.doc.lines ? editor.state.doc.line(traceLine) : null
    editor.dispatch({effects: [
      markStep.of(row?.from),
      ...(row ? [EditorView.scrollIntoView(row.from, {y: 'nearest'})] : []),
    ]})
  }, [traceLine])

  function format() {
    const editor = view.current
    const before = editor.state.doc
    const job = new Worker(new URL('./format.worker.js', import.meta.url), {type: 'module'})
    worker.current = { terminate() { clearTimeout(timer); job.terminate() } }
    setMessage('Formatting…')
    const timer = setTimeout(() => finish('Formatting timed out. Try again.'), 30000)
    function finish(status) {
      clearTimeout(timer)
      job.terminate()
      worker.current = null
      setMessage(status)
    }
    job.onerror = () => finish('Formatter unavailable. Try again online.')
    job.onmessage = ({ data }) => {
      if (editor.state.doc !== before || editor.state.readOnly) return finish('Copy changed or running. Try again.')
      if (data === false) return finish('Formatter unavailable. Try again online.')
      if (data === null) return finish('Could not format. Check Python syntax.')
      if (data === before.toString()) return finish('Already formatted.')
      editor.dispatch({changes: {from: 0, to: before.length, insert: data},
        annotations: [isolateHistory.of('full'), Transaction.userEvent.of('input.format')]})
      editor.focus()
      finish('Formatted. Undo with Ctrl or ⌘ Z.')
    }
    job.postMessage(before.toString())
  }
  const dark = theme.dark
  return <div className={'rounded-lg border overflow-hidden ' + theme.bgSecondary + ' ' + theme.border}
    style={{ '--keyword': dark ? '#cfb6ff' : '#7139a4', '--literal': dark ? '#86e3be' : '#07664b',
      '--symbol': dark ? '#96caff' : '#1856a1', '--comment': dark ? '#b2bfcd' : '#505c69' }}>
    <div ref={host} className="h-[43dvh] min-h-48 resize-y overflow-hidden" />
    <div className={'flex flex-wrap items-center gap-x-4 px-3 text-xs border-t ' + theme.border}>
      <button type="button" className="min-h-10 underline" disabled={busy || code.length > 100000}
        onClick={() => { if (!worker.current) format() }}>Format code</button>
      {line > 0 && line <= code.split('\n').length && <button type="button" className="underline min-h-10"
        onClick={() => {
          const editor = view.current
          editor.dispatch({selection: {anchor: editor.state.doc.line(line).from}, scrollIntoView: true})
          editor.focus()
        }}>Go to line {line}</button>}
      <span role="status">{message}</span>
      <span className="ml-auto font-mono">{position}</span>
    </div>
  </div>
}
