import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { PersonalizationSection } from './PersonalizationSection';
import { apiFetch } from '../../utils/apiFetch';

vi.mock('../../utils/apiFetch', () => ({
  apiFetch: vi.fn(),
}));

const theme = {
  bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '',
  textSecondary: '', textMuted: '', hover: '',
};

describe('PersonalizationSection', () => {
  let state;
  let lastPutBody;

  beforeEach(() => {
    lastPutBody = null;
    state = {
      enabled: true,
      global: ['Prefers visual Mermaid diagrams', 'Working on Chapter 2', 'Likes concise code samples'],
      globalPinned: ['Prefers visual Mermaid diagrams'],
      globalArchived: ['Prefers plain English'],
      globalLocalOnly: false,
      globalCanCompact: true,
      scopes: [{
        scopeKind: 'project',
        scopeId: '12345678-aaaa',
        notes: ['Mastered Chapter 1', 'Needs practice on pointers'],
        pinned: [],
        archived: [],
        localOnly: true,
        canCompact: false,
      }],
      maxNotesPerScope: 8,
      noteMaxChars: 150,
    };
    apiFetch.mockReset();
    apiFetch.mockImplementation(async (_h, _p, path, init = {}) => {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      if (method === 'GET' && path === '/v1/me/memory') {
        return { ok: true, json: async () => ({ ...state }) };
      }
      if (method === 'PUT' && path === '/v1/me/memory/settings') {
        state = { ...state, enabled: body.enabled };
        return { ok: true, json: async () => ({ ...state }) };
      }
      if (method === 'PUT' && path === '/v1/me/memory/notes') {
        lastPutBody = body;
        if (body.scopeKind === 'global') {
          state = {
            ...state,
            global: body.notes,
            globalPinned: body.pinned ?? state.globalPinned,
            globalArchived: body.archived ?? state.globalArchived,
          };
        }
        return { ok: true, json: async () => ({ ...state }) };
      }
      if (method === 'POST' && path === '/v1/me/memory/compact') {
        state = {
          ...state,
          global: ['Prefers visual Mermaid diagrams', 'Studying Chapter 2 with concise code'],
        };
        return { ok: true, json: async () => ({ ...state, compacted: true }) };
      }
      if (method === 'DELETE' && path === '/v1/me/memory') {
        state = { ...state, global: [], globalPinned: [], globalArchived: [], scopes: [] };
        return { ok: true, json: async () => ({ ...state, deleted: 2 }) };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    });
  });

  it('renders nothing and makes no request without chat capability', () => {
    const { container } = render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={false} />);
    expect(container.innerHTML).toBe('');
    expect(apiFetch).not.toHaveBeenCalled();
  });

  it('loads, adds (auto-pinned), toggles, and clears user personalization memory', async () => {
    render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
    expect(await screen.findByText(/Prefers visual Mermaid diagrams/)).toBeInTheDocument();
    expect(screen.getByText(/Mastered Chapter 1/)).toBeInTheDocument();
    expect(screen.getByText(/Local-only \(cloud compact off\)/)).toBeInTheDocument();

    const input = screen.getByLabelText('Add a preference note');
    fireEvent.change(input, { target: { value: 'Give two quiz questions per section' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Give two quiz questions per section/)).toBeInTheDocument();
    expect(lastPutBody.pinned).toContain('Give two quiz questions per section');

    fireEvent.click(screen.getByLabelText('Learn from my conversations'));
    await waitFor(() => expect(screen.getByLabelText('Learn from my conversations')).not.toBeChecked());

    fireEvent.click(screen.getByRole('button', { name: 'Clear all saved memory' }));
    await waitFor(() => expect(screen.queryByText(/Prefers visual Mermaid diagrams/)).toBeNull());
  });

  it('supports inline editing, pin toggling, inactive restore/swap, and compaction', async () => {
    render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
    expect(await screen.findByText(/Working on Chapter 2/)).toBeInTheDocument();

    // Inline edit an active note
    fireEvent.click(screen.getByLabelText('Edit Working on Chapter 2'));
    const editBox = screen.getByLabelText('Edit note 2');
    fireEvent.change(editBox, { target: { value: 'Working on Chapter 3' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText(/Working on Chapter 3/)).toBeInTheDocument();
    expect(lastPutBody.pinned).toContain('Working on Chapter 3');

    // Unpin an existing pinned note so 2 unpinned notes remain for compaction
    fireEvent.click(screen.getByLabelText('Unpin Working on Chapter 3'));
    await waitFor(() => expect(lastPutBody.pinned).not.toContain('Working on Chapter 3'));

    // Compact global scope
    fireEvent.click(screen.getByLabelText('Compact Global preferences'));
    expect(await screen.findByText('Notes compacted.')).toBeInTheDocument();
    expect(screen.getByText(/Studying Chapter 2 with concise code/)).toBeInTheDocument();

    // Expand Inactive notes and swap an inactive note with an active note
    fireEvent.click(screen.getByRole('button', { name: /Inactive notes \(1\)/ }));
    expect(screen.getByText(/Prefers plain English/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Replace an active note with Prefers plain English'));
    fireEvent.click(screen.getByRole('button', { name: /Swap with: Studying Chapter 2 with concise code/ }));

    await waitFor(() => {
      expect(lastPutBody.notes).toContain('Prefers plain English');
      expect(lastPutBody.notes).not.toContain('Studying Chapter 2 with concise code');
      expect(lastPutBody.archived).toContain('Studying Chapter 2 with concise code');
    });
  });
});
