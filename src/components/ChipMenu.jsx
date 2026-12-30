import { useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useMenuDismiss } from '../hooks/useMenuDismiss';

/**
 * A chip that shows the current choice and opens a menu of the others above it: the message box's small switches
 * (the language you speak, how much the model thinks). `options`: [{ code, label, detail? }]. `label` names the choice
 * for screen readers ("Speaking: Auto"), `shown` is the chip's text. `children`: rows after the options, given
 * `close`.
 */
export default function ChipMenu({ theme, icon: Icon, label, shown, title, value, options, onChange, className = '', children = null }) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef(null);
  const openerRef = useRef(null);
  const close = () => setOpen(false);
  useMenuDismiss({ open, onClose: close, wrapRef, openerRef });
  return (
    <div ref={wrapRef} data-own-keys className={`relative ${className}`}>
      <button
        type="button"
        ref={openerRef}
        onClick={() => setOpen((v) => !v)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={title}
        className={`min-h-11 flex items-center gap-1.5 px-3 rounded-xl border text-xs font-bold ${theme.border} ${theme.bgTertiary} ${theme.text} ${theme.hover}`}
      >
        <Icon size={16} aria-hidden="true" className={theme.textSecondary} />
        <span className="max-w-[9rem] truncate">{shown}</span>
        <ChevronDown size={12} aria-hidden="true" className={theme.textSecondary} />
      </button>
      {open && (
        // Above the chip: it sits at the bottom of the screen, beside the message box or in the Talk panel.
        <div role="menu" aria-label={title}
          className={`absolute bottom-full mb-2 left-0 w-64 max-h-80 overflow-y-auto rounded-xl shadow-2xl border ${theme.border} ${theme.bgSecondary} z-40`}>
          {options.map((o) => (
            <button
              key={o.code}
              type="button"
              role="menuitemradio"
              aria-checked={o.code === value}
              onClick={() => { close(); onChange(o.code); }}
              className={`w-full flex flex-col px-4 py-2.5 text-left ${theme.hover} ${o.code === value ? 'text-blue-500' : theme.text}`}
            >
              <span className="text-sm font-semibold">{o.label}</span>
              {o.detail && <span className={`text-[10px] ${theme.textMuted}`}>{o.detail}</span>}
            </button>
          ))}
          {children?.(close)}
        </div>
      )}
    </div>
  );
}
