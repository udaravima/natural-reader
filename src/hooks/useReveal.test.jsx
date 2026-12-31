import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef, useState } from 'react';
import { revealWhileLoading } from '../lib/reveal';
import { useEditorInView, useRevealFoldOuts } from './useReveal';

let shown;
beforeEach(() => {
    shown = [];
    Element.prototype.scrollIntoView = function () { shown.push(this); };
});
afterEach(() => { cleanup(); delete Element.prototype.scrollIntoView; delete window.matchMedia; vi.useRealTimers(); });
const mouse = () => { window.matchMedia = (q) => ({ matches: q === '(pointer: fine)' }); };

function List() {
    const [items, setItems] = useState(['a', 'b']);
    const [open, setOpen] = useState(null);
    const { ref, show, landOn } = useEditorInView(open);
    return (
        <section ref={ref}>
            <button data-opens="new" onClick={() => (open === 'new' ? show() : setOpen('new'))}>Add</button>
            {open && <div data-editor data-testid="editor"><h3 tabIndex={-1}>Editor</h3><input aria-label="Name" />
                <button onClick={() => setOpen(null)}>Cancel</button>
                <button onClick={() => { setItems([...items, 'c']); landOn('c'); setOpen(null); }}>Save</button></div>}
            {items.map((i) => <div key={i} data-card data-testid={i}><button data-opens={i} onClick={() => setOpen(i)}>{`Edit ${i}`}</button></div>)}
        </section>
    );
}
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('an editor that opens from a list', () => {
    it('comes into view with the cursor in a new one’s first field, and again when pressed again', () => {
        mouse();
        render(<List />);
        press('Add');
        expect(shown).toEqual([screen.getByTestId('editor')]);
        expect(screen.getByLabelText('Name')).toHaveFocus();
        press('Add');
        expect(shown).toHaveLength(2);
    });

    it('takes the focus on its heading on a touch screen, and for one that exists', () => {
        render(<List />);
        press('Add');
        expect(screen.getByRole('heading')).toHaveFocus();
        press('Cancel');
        mouse();
        press('Edit b');
        expect(screen.getByRole('heading')).toHaveFocus();
    });

    it('gives the focus back to the button that opened it, with its card in view', () => {
        render(<List />);
        press('Edit b');
        press('Cancel');
        expect(screen.getByRole('button', { name: 'Edit b' })).toHaveFocus();
        expect(shown.at(-1)).toBe(screen.getByTestId('b'));
    });

    it('lands on what was just made', () => {
        render(<List />);
        press('Add');
        press('Save');
        expect(screen.getByRole('button', { name: 'Edit c' })).toHaveFocus();
        expect(shown.at(-1)).toBe(screen.getByTestId('c'));
    });

    it('moves nothing before anything was opened', () => {
        render(<List />);
        expect(shown).toEqual([]);
        expect(document.body).toHaveFocus();
    });
});

describe('fold-outs', () => {
    function Folds() {
        const ref = useRef(null);
        useRevealFoldOuts(ref);
        return <div ref={ref}><details data-testid="one"><summary>One</summary>Text</details><details data-testid="two"><summary>Two</summary>Text</details></div>;
    }
    const toggle = (el, open) => { el.open = open; fireEvent(el, new Event('toggle')); };

    it('come into view when a person opens them, not when they open by themselves or close', () => {
        render(<Folds />);
        const one = screen.getByTestId('one');
        toggle(one, true);
        expect(shown).toEqual([]);
        toggle(one, false);
        fireEvent.click(screen.getByText('One'));
        toggle(one, true);
        expect(new Set(shown)).toEqual(new Set([one]));
        const n = shown.length;
        fireEvent.click(screen.getByText('One'));
        toggle(one, false);
        expect(shown).toHaveLength(n);
    });
});

describe('something that is still loading', () => {
    it('stays in view as it grows, until the person acts', async () => {
        const root = document.createElement('div');
        document.body.append(root);
        revealWhileLoading(root, () => root.querySelector('p'));
        expect(shown).toEqual([]);
        await act(async () => { root.innerHTML = '<p>There</p>'; });
        expect(shown).toHaveLength(1);
        window.dispatchEvent(new Event('wheel'));
        await act(async () => { root.append(document.createElement('hr')); });
        expect(shown).toHaveLength(1);
        root.remove();
    });

    it('lets go after a while', async () => {
        vi.useFakeTimers();
        const root = document.createElement('div');
        revealWhileLoading(root, () => root, { ms: 500 });
        vi.advanceTimersByTime(501);
        root.append(document.createElement('hr'));
        await vi.advanceTimersByTimeAsync(1);
        expect(shown).toHaveLength(1);
    });
});
