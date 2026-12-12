import { useLayoutEffect, useRef } from 'react';
import { X } from 'lucide-react';

export default function SidebarFrame({ mobile, open, onClose, label, theme, children }) {
    const ref = useRef(null);
    useLayoutEffect(() => {
        const dialog = ref.current;
        if (!dialog || !open) return;
        dialog.showModal();
        return () => dialog.close();
    }, [mobile, open]);

    if (!mobile) {
        return (
            <aside aria-label={label} inert={!open}
                className={`relative ${open ? 'w-80' : 'w-0'} overflow-hidden ${theme.bgSecondary} border-r ${theme.border} transition-[width] duration-300`}>
                {children}
            </aside>
        );
    }
    return (
        <dialog ref={ref} role="dialog" aria-label={label} onCancel={onClose}
            onClick={event => {
                if (event.target === ref.current && event.clientX > ref.current.getBoundingClientRect().right) onClose();
            }}
            className={`fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-80 max-w-full overflow-hidden ${theme.bgSecondary} ${theme.text} backdrop:bg-black/50`}>
            <div className="h-14 flex items-center justify-between px-3">
                <span className="font-semibold">{label}</span>
                <button aria-label="Close sidebar" className="grid place-items-center" onClick={onClose}><X size={20} /></button>
            </div>
            <div className="h-[calc(100%-3.5rem)]">{children}</div>
        </dialog>
    );
}
