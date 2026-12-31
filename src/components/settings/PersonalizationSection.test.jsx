import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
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
  let compactReply;
  let getCount;

  beforeEach(() => {
    lastPutBody = null;
    compactReply = null;
    getCount = 0;
    state = {
      enabled: true,
      global: ['Prefers visual Mermaid diagrams', 'Working on Chapter 2', 'Likes concise code samples'],
      globalPinned: ['Prefers visual Mermaid diagrams'],
      globalArchived: ['Prefers plain English'],
      globalLocal: [],
      globalLocalOnly: false,
      globalCanCompact: true,
      helperAvailable: true,
      helperLocal: false,
      adaptiveProfiles: [{ id: 'p1', name: 'Tutor' }],
      scopes: [{
        scopeKind: 'project',
        scopeId: '12345678-aaaa',
        notes: ['Mastered Chapter 1', 'Needs practice on pointers'],
        pinned: [],
        archived: [],
        local: ['Mastered Chapter 1', 'Needs practice on pointers'],
        localOnly: true,
        canCompact: false,
        scopeName: 'Thesis',
        scopeAvailable: true,
      }],
      maxNotesPerScope: 8,
      noteMaxChars: 150,
    };
    apiFetch.mockReset();
    apiFetch.mockImplementation(async (_h, _p, path, init = {}) => {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      if (method === 'GET' && path === '/v1/me/memory') {
        getCount += 1;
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
            globalLocal: body.local ?? state.globalLocal,
          };
        }
        return { ok: true, json: async () => ({ ...state }) };
      }
      if (method === 'POST' && path === '/v1/me/memory/compact') {
        if (compactReply) return compactReply;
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

    window.confirm = vi.fn(() => true);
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

  describe('local notes', () => {
    const LOCAL_TIP = "Learned in a chat on your own server's model. Not shown to cloud models.";

    it('marks local notes and releases only the chosen one', async () => {
      state.global = ['Working on Chapter 2', 'Likes concise code samples'];
      state.globalLocal = ['Working on Chapter 2', 'Likes concise code samples'];
      state.scopes = [];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText(/Working on Chapter 2/)).toBeInTheDocument();
      const badges = within(screen.getByRole('list', { name: 'Saved preferences' })).getAllByText('Local');
      expect(badges).toHaveLength(2);
      expect(badges[0]).toHaveAttribute('title', LOCAL_TIP);
      expect(screen.getByText(/Global preferences \(2\/8\) · 2 Local/)).toBeInTheDocument();

      fireEvent.click(screen.getByRole('button', { name: 'Allow in cloud chats: Working on Chapter 2' }));
      await waitFor(() => expect(lastPutBody).not.toBeNull());
      expect(lastPutBody.local).toEqual(['Likes concise code samples']);
      expect(lastPutBody.notes).toEqual(['Working on Chapter 2', 'Likes concise code samples']);
    });

    it('keeps the mark when a local note is edited', async () => {
      state.global = ['Working on Chapter 2', 'Likes concise code samples'];
      state.globalLocal = ['Working on Chapter 2'];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText(/Working on Chapter 2/)).toBeInTheDocument();
      fireEvent.click(screen.getByLabelText('Edit Working on Chapter 2'));
      fireEvent.change(screen.getByLabelText('Edit note 1'), { target: { value: 'Working on Chapter 3' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(lastPutBody).not.toBeNull());
      expect(lastPutBody.local).toEqual(['Working on Chapter 3']);
    });

    it('keeps the mark when an inactive local note is restored', async () => {
      state.globalLocal = ['Prefers plain English'];
      state.scopes = [];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      fireEvent.click(await screen.findByRole('button', { name: /Inactive notes \(1\)/ }));
      const inactive = screen.getByRole('list', { name: 'Global preferences inactive notes' });
      expect(within(inactive).getByText('Local')).toHaveAttribute('title', LOCAL_TIP);
      expect(within(screen.getByRole('list', { name: 'Saved preferences' })).queryByText('Local')).toBeNull();
      fireEvent.click(screen.getByLabelText('Restore Prefers plain English'));
      await waitFor(() => expect(lastPutBody).not.toBeNull());
      expect(lastPutBody.local).toEqual(['Prefers plain English']);
    });

    it('keeps both marks when a local note is swapped with an active local one', async () => {
      state.globalLocal = ['Prefers plain English', 'Working on Chapter 2'];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      fireEvent.click(await screen.findByRole('button', { name: /Inactive notes \(1\)/ }));
      fireEvent.click(screen.getByLabelText('Replace an active note with Prefers plain English'));
      fireEvent.click(screen.getByRole('button', { name: /Swap with: Working on Chapter 2/ }));
      await waitFor(() => expect(lastPutBody).not.toBeNull());
      expect([...lastPutBody.local].sort()).toEqual(['Prefers plain English', 'Working on Chapter 2']);
      expect(lastPutBody.archived).toContain('Working on Chapter 2');
    });

    it('shows no Local suffix on a card without local notes', async () => {
      state.scopes = [];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText(/Global preferences \(3\/8\)/)).toBeInTheDocument();
      expect(screen.queryByText(/· \d+ Local/)).toBeNull();
    });

    it('omits `local` from a save when the response had no marks field', async () => {
      state.scopes = [];
      delete state.globalLocal;
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      fireEvent.change(await screen.findByLabelText('Add a preference note'), { target: { value: 'One more note' } });
      fireEvent.click(screen.getByRole('button', { name: 'Add' }));
      await waitFor(() => expect(lastPutBody).not.toBeNull());
      expect('local' in lastPutBody).toBe(false);
    });

    describe('the "Local-only (cloud compact off)" label', () => {
      const setup = (over) => {
        state.scopes = [];
        state.globalPinned = [];
        state.globalCanCompact = false;
        Object.assign(state, over);
        render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      };
      const LABEL = /Local-only \(cloud compact off\)/;

      it('is hidden when a local helper is configured', async () => {
        setup({ helperLocal: true, global: ['a one', 'b two', 'c three'], globalLocal: ['a one', 'b two'] });
        await screen.findByText(/a one/);
        expect(screen.queryByText(LABEL)).toBeNull();
      });

      it('is hidden with a cloud helper and one typed plus one local note', async () => {
        setup({ global: ['typed one', 'local one'], globalLocal: ['local one'] });
        await screen.findByText(/typed one/);
        expect(screen.queryByText(LABEL)).toBeNull();
      });

      it('shows with a cloud helper, two local notes and one typed note', async () => {
        setup({ global: ['typed one', 'local one', 'local two'], globalLocal: ['local one', 'local two'] });
        expect(await screen.findByText(LABEL)).toBeInTheDocument();
      });
    });

    it('shows the explainer copy', async () => {
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText(/Notes learned in chats on your own server's models are marked Local and are never shown to cloud models\./)).toBeInTheDocument();
      expect(screen.queryByText(/Local model chats never send memory updates/)).toBeNull();
    });
  });

  describe('assistants that learn', () => {
    it('says so when no assistant learns', async () => {
      state.adaptiveProfiles = [];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText(
        'None of your assistants learn yet. Notes you add here are kept, but no chat uses them until an administrator turns on "Learn and adapt to each person" for a profile.',
      )).toBeInTheDocument();
    });

    it('lists the assistants that learn instead of the hint', async () => {
      state.adaptiveProfiles = [{ id: 'a', name: 'Tutor' }, { id: 'b', name: 'Coach' }];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText('Used in chats with: Tutor, Coach')).toBeInTheDocument();
      expect(screen.queryByText(/None of your assistants learn yet/)).toBeNull();
    });
  });

  describe('card titles', () => {
    const card = (extra) => ({
      scopeKind: 'project', scopeId: 'x1', notes: ['One note here'], pinned: [], archived: [], local: [],
      localOnly: false, canCompact: false, ...extra,
    });

    it('names cards and never reveals a project the person left', async () => {
      state.scopes = [
        card({ scopeId: 'a', scopeName: 'Thesis', scopeAvailable: true }),
        card({ scopeId: 'b', scopeName: null, scopeAvailable: false }),
        card({ scopeKind: 'profile', scopeId: 'c', scopeName: 'Tutor', scopeAvailable: true }),
        card({ scopeKind: 'profile', scopeId: 'd', scopeName: 'Quiet', scopeAvailable: false }),
        card({ scopeKind: 'profile', scopeId: 'e', scopeName: null, scopeAvailable: false }),
      ];
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      expect(await screen.findByText(/Project: Thesis/)).toBeInTheDocument();
      expect(screen.getByText(/A project you're no longer in/)).toBeInTheDocument();
      expect(screen.getByText(/Profile: Tutor \(/)).toBeInTheDocument();
      expect(screen.getByText(/Profile: Quiet \(turned off\)/)).toBeInTheDocument();
      expect(screen.getByText(/A deleted profile/)).toBeInTheDocument();
    });
  });

  describe('compact messages', () => {
    const openCompact = async () => {
      render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
      fireEvent.click(await screen.findByLabelText('Unpin Prefers visual Mermaid diagrams'));
      await waitFor(() => expect(lastPutBody).not.toBeNull());
      fireEvent.click(await screen.findByLabelText('Compact Global preferences'));
    };

    it('shows a refusal message from the real error shape, and reloads on "changed"', async () => {
      compactReply = {
        ok: false,
        status: 409,
        json: async () => ({ detail: { error: 'changed', message: 'Your notes changed while they were being compacted. Try again.' } }),
      };
      await openCompact();
      expect(await screen.findByText('Your notes changed while they were being compacted. Try again.')).toBeInTheDocument();
      await waitFor(() => expect(getCount).toBeGreaterThanOrEqual(2));
    });

    it('shows other refusals as text, not a crash', async () => {
      compactReply = {
        ok: false,
        status: 409,
        json: async () => ({ detail: { error: 'helper_off', message: 'No helper model is configured for memory compaction.' } }),
      };
      await openCompact();
      expect(await screen.findByText('No helper model is configured for memory compaction.')).toBeInTheDocument();
    });

    it('tells the person local notes were left as they are', async () => {
      compactReply = { ok: true, json: async () => ({ ...state, compacted: true, localSkipped: true }) };
      await openCompact();
      expect(await screen.findByText(/Notes compacted\./)).toBeInTheDocument();
      expect(screen.getByText(/Local notes were left as they are: no local helper model is set up\./)).toBeInTheDocument();
    });
  });
});
