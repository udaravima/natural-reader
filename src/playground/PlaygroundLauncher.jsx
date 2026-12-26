import { useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Play, X } from 'lucide-react'

// Mount the editor only after a deliberate click. Closing unmounts the
// editor, which cancels pending downloads and disposes any running worker.
export default function PlaygroundLauncher({ theme, label, filename, className, children }) {
  const dialog = useRef(null)
  const [open, setOpen] = useState(false)
  useLayoutEffect(() => {
    if (open) dialog.current.showModal()
  }, [open])
  return <>
    <button type="button" aria-haspopup="dialog" aria-label={filename ? `${label} for ${filename}` : label}
      className={className || 'inline-flex items-center gap-1 min-h-10 rounded-lg px-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800'}
      onClick={() => setOpen(true)}>
      <Play size={15} aria-hidden="true" /> {label}
    </button>
    {open && createPortal(<dialog ref={dialog} aria-label="Python playground" data-own-keys
      onClose={() => setOpen(false)}
      className={`m-auto w-3xl max-w-[96vw] max-h-[94dvh] overflow-y-auto rounded-2xl p-4 shadow-xl backdrop:bg-black/50 ${theme.bg} ${theme.text}`}>
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold text-lg">Python playground</h2>
        <button type="button" aria-label="Close playground" onClick={() => dialog.current.close()}
          className={`rounded-lg p-3 ${theme.hover}`}><X size={18} aria-hidden="true" /></button>
      </div>
      {filename && <p className="break-all font-mono text-sm">{filename}</p>}
      {children}
    </dialog>, document.body)}
  </>
}
