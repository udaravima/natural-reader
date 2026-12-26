import { useContext, useState } from 'react'
import { DebugChat } from './debugChat'

export default function ErrorReview({ summary }) {
  const chat = useContext(DebugChat)
  const [draft, setDraft] = useState(null)
  if (!chat) return null
  if (draft === null) return (
    <button type="button" className="underline min-h-10"
      onClick={() => setDraft(`I got ${summary} in Python. Explain the likely causes and show a small example of a fix. Ask for details if needed.`)}>
      Review error for chat
    </button>
  )
  return <div className="space-y-2">
    <label className="block">Message for a new chat
      <textarea className="mt-1 w-full rounded border border-current/30 bg-transparent p-2"
        spellCheck={false} rows={5} maxLength={4000} value={draft}
        onChange={event => setDraft(event.target.value)} />
    </label>
    <p>Add any relevant code here and remove private details. Opening Chat discards unsaved playground edits
      and saves this draft on this device. No documents are selected. You choose when to send.</p>
    {chat.blocked && <p role="status">{chat.blocked}</p>}
    <div className="flex flex-wrap gap-4">
      <button type="button" disabled={!!chat.blocked || !draft.trim()}
        className="rounded bg-blue-700 px-3 py-2 text-white disabled:opacity-50"
        onClick={() => chat.open(draft.trim())}>Open draft in Chat</button>
      <button type="button" onClick={() => setDraft(null)}>Cancel</button>
    </div>
  </div>
}
