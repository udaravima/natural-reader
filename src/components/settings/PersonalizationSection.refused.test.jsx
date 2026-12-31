import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';
import { PersonalizationSection } from './PersonalizationSection';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const memory = { enabled: true, global: ['Short answers'], globalPinned: [], globalArchived: [], globalLocal: [],
  scopes: [{ scopeKind: 'profile', scopeId: 'p1', scopeName: 'Tutor', notes: ['Likes diagrams'], pinned: [], archived: [], local: [] }], maxNotesPerScope: 8, noteMaxChars: 150 };
const WHY = 'The database is unavailable.';

let change, shown;
beforeEach(async () => {
  shown = [];
  Element.prototype.scrollIntoView = function () { shown.push(this); };
  change = () => json(503, { detail: { error: 'db_unavailable', message: WHY } });
  apiFetch.mockImplementation(async (h, p, path, opts) => (opts?.method ? change(opts) : json(200, memory)));
  window.confirm = vi.fn(() => true);
  render(<PersonalizationSection theme={theme} apiHost="h" apiPort={1} canChat />);
  await screen.findByText(/Short answers/);
});
afterEach(() => { cleanup(); delete Element.prototype.scrollIntoView; vi.restoreAllMocks(); });
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));

describe('memory notes the server refused to save', () => {
  it('a new one stays in its box, with the reason', async () => {
    const box = screen.getByLabelText('Add a preference note');
    fireEvent.change(box, { target: { value: 'Metric units' } });
    press('Add');
    expect(await screen.findByText(WHY)).toBeInTheDocument();
    await waitFor(() => expect(shown.at(-1)).toBe(screen.getByText(WHY)));
    expect(box).toHaveValue('Metric units');
  });

  it('a changed one stays open with what was typed', async () => {
    press('Edit Short answers');
    fireEvent.change(screen.getByLabelText('Edit note 1'), { target: { value: 'Long answers' } });
    press('Save');
    await screen.findByText(WHY);
    expect(screen.getByLabelText('Edit note 1')).toHaveValue('Long answers');
  });

  it('says why in the card that was pressed, every time', async () => {
    const card = screen.getByText(/Profile: Tutor/).closest('.border-t');
    press('Remove Likes diagrams');
    expect(card).toContainElement(await screen.findByText(WHY));
    press('Remove Likes diagrams');
    await waitFor(() => expect(shown).toHaveLength(2));
    expect(card).toContainElement(shown[1]);
  });

  it('says so when the server cannot be reached', async () => {
    change = () => { throw new TypeError('Failed to fetch'); };
    press('Remove Short answers');
    expect(await screen.findByText('The server could not be reached.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Short answers' })).toBeEnabled();
  });

  it('turning learning off says why it did not', async () => {
    fireEvent.click(screen.getByLabelText('Learn from my conversations'));
    expect(await screen.findByText(WHY)).toBeInTheDocument();
    expect(screen.getByLabelText('Learn from my conversations')).toBeChecked();
  });
});

describe('Clear all saved memory', () => {
  const deletes = () => apiFetch.mock.calls.filter(([, , , o]) => o?.method === 'DELETE').length;

  it('asks first, and does nothing on no', () => {
    window.confirm = vi.fn(() => false);
    press('Clear all saved memory');
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(deletes()).toBe(0);
  });

  it('says why when it is refused', async () => {
    press('Clear all saved memory');
    expect(await screen.findByText(WHY)).toBeInTheDocument();
    expect(deletes()).toBe(1);
  });
});
