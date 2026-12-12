import userEvent from '@testing-library/user-event';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import WelcomeScreen from './WelcomeScreen';

const theme = { canvasBg: '', bgTertiary: '', textMuted: '', border: '', textSecondary: '', borderSecondary: '', hover: '', text: '' };
const books = [{ fileName: 'Thesis.pdf', size: 1048576, lastOpened: 0, fileType: 'pdf' }];

const mount = (over = {}) => {
    const props = { theme, fileInputRef: { current: { click: vi.fn() } }, recentBooks: books,
        openFromLibrary: vi.fn(), removeFromLibrary: vi.fn(), openFolder: null, ...over };
    render(<WelcomeScreen {...props} />);
    return props;
};

describe('WelcomeScreen — a recent-book row', () => {
    afterEach(() => vi.restoreAllMocks());

    it('has no <button> inside a <button>', () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        mount();
        const row = screen.getByRole('button', { name: /Open Thesis/ });
        expect(row.tagName).toBe('BUTTON');
        expect(row.querySelector('button')).toBeNull();
        expect(errors.mock.calls.flat().join(' ')).not.toMatch(/descendant of <button>|validateDOMNesting/);
    });

    it('opens on click, Enter and Space', async () => {
        const user = userEvent.setup();
        const { openFromLibrary } = mount();
        const row = screen.getByRole('button', { name: /Open Thesis/ });
        await user.click(row);
        await user.keyboard('{Enter} ');
        expect(openFromLibrary).toHaveBeenCalledTimes(3);
        expect(openFromLibrary).toHaveBeenCalledWith('Thesis.pdf');
        expect(row.tabIndex).toBe(0);
    });

    it('the remove control removes without opening, by click or keyboard', () => {
        const { openFromLibrary, removeFromLibrary } = mount();
        const remove = screen.getByRole('button', { name: 'Remove Thesis.pdf from library' });
        fireEvent.click(remove);
        fireEvent.keyDown(remove, { key: 'Enter' });
        expect(removeFromLibrary).toHaveBeenCalledWith('Thesis.pdf', expect.anything());
        expect(openFromLibrary).not.toHaveBeenCalled();
    });
});

it('switches the local example and opens a text document', () => {
    const onOpenSample = vi.fn();
    mount({ onOpenSample, canChat: true });
    const summary = screen.getByRole('button', { name: 'Summarize' });
    fireEvent.click(summary);
    expect(summary).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText(/A long-dark lighthouse/)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Open sample story' }));
    expect(onOpenSample).toHaveBeenCalledWith(expect.stringContaining('The lighthouse'), 'The Last Crossing.txt');
});

it('keeps the sample readable without chat access', () => {
    mount({ onOpenSample: vi.fn(), canChat: false });
    expect(screen.queryByText('AI example')).toBeNull();
    expect(screen.getByRole('button', { name: 'Open sample story' })).toBeVisible();
});

describe('From Library', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('loads on demand and opens the selected server document without local history', async () => {
        const docs = Array.from({ length: 15 }, (_, i) => ({ doc_id: String(i), file_name: 'Notes_' + i + '.pdf' }));
        const fetch = vi.fn().mockResolvedValue({ ok: true, json: async () => docs });
        vi.stubGlobal('fetch', fetch);
        const { onOpenLibraryDoc } = mount({ recentBooks: [], onOpenLibraryDoc: vi.fn(), apiHost: '' });
        expect(fetch).not.toHaveBeenCalled();
        fireEvent.click(screen.getByRole('button', { name: 'From Library' }));
        fireEvent.change(await screen.findByRole('searchbox'), { target: { value: 'notes 14' } });
        expect(screen.queryByText('Notes_2.pdf')).toBeNull();
        await userEvent.click(screen.getByText('Notes_14.pdf'));
        expect(onOpenLibraryDoc).toHaveBeenCalledWith(docs[14]);
    });

    it('can retry a failed request and shows an empty library', async () => {
        vi.stubGlobal('fetch', vi.fn().mockRejectedValueOnce(new Error()).mockResolvedValue({ ok: true, json: async () => [] }));
        mount({ onOpenLibraryDoc: vi.fn(), apiHost: '' });
        fireEvent.click(screen.getByText('From Library'));
        fireEvent.click(await screen.findByText('Retry'));
        expect(await screen.findByText(/No saved documents/)).toBeVisible();
    });
});
