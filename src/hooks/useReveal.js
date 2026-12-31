import { useEffect, useRef } from 'react';
import { finePointer, reveal, revealWhileLoading } from '../lib/reveal';

/**
 * A fold-out (<details>) that is opened in `ref` comes into view, with what it loads. Not one that opens by itself.
 * `here`: whether what `ref` is on is on the page now, for a window that comes and goes.
 */
export function useRevealFoldOuts(ref, here = true) {
    useEffect(() => {
        const root = ref.current;
        if (!root) return undefined;
        let pressed = null, stop = null;
        const onClick = (e) => { pressed = e.target.closest?.('summary')?.parentElement ?? null; };   // Enter and Space click too
        const onToggle = (e) => {
            if (!e.target.open || e.target !== pressed) return;
            stop?.();
            stop = revealWhileLoading(e.target, () => e.target);
        };
        root.addEventListener('click', onClick, true);
        root.addEventListener('toggle', onToggle, true);      // toggle doesn't bubble
        return () => {
            stop?.();
            root.removeEventListener('click', onClick, true);
            root.removeEventListener('toggle', onToggle, true);
        };
    }, [ref, here]);
}

/**
 * An editor that opens from a list. `open`: the id of what is being edited, 'new', or null for the list alone. When it
 * opens it comes into view and takes the focus: the first field of a new one for someone with a mouse, else its
 * heading, so no keyboard covers it. When it closes, the focus goes back to the button that opened it.
 *
 * Put `ref` on the section, `data-editor` on the editor (its first heading with tabIndex={-1}) and `data-opens={id}` on
 * each button that opens one. `landOn(id)`: go to that one's button instead, for something just made. `show()`: bring
 * the open editor back into view.
 */
export function useEditorInView(open) {
    const ref = useRef(null);
    const before = useRef(null);
    const last = useRef(null);       // the editor that was brought into view
    const landing = useRef(null);

    const show = () => {
        const editor = ref.current?.querySelector('[data-editor]');
        if (!editor) return;
        last.current = editor;
        const first = open === 'new' && finePointer() ? editor.querySelector('input') : null;
        reveal(editor, { focus: first ?? editor.querySelector('h3') });
    };

    useEffect(() => {
        const was = before.current;
        before.current = open;
        if (open) {
            // The same editor under another id: a new one that was just saved. It stays where it is.
            if (!last.current || last.current !== ref.current?.querySelector('[data-editor]')) show();
            return;
        }
        last.current = null;
        if (!was) return;
        const to = landing.current ?? was;
        landing.current = null;
        const buttons = [...(ref.current?.querySelectorAll('[data-opens]') ?? [])];
        const button = buttons.find((b) => b.dataset.opens === to) ?? buttons.find((b) => b.dataset.opens === 'new');
        if (button) reveal(button.closest('[data-card]') ?? button, { focus: button });
        // eslint-disable-next-line react-hooks/exhaustive-deps -- only when what is open changes
    }, [open]);

    return { ref, show, landOn: (id) => { landing.current = id; } };
}
