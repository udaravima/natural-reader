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

  beforeEach(() => {
    state = {
      enabled: true,
      global: ['Prefers visual Mermaid diagrams'],
      scopes: [{ scopeKind: 'project', scopeId: '12345678-aaaa', notes: ['Mastered Chapter 1'] }],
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
        if (body.scopeKind === 'global') state = { ...state, global: body.notes };
        return { ok: true, json: async () => ({ ...state }) };
      }
      if (method === 'DELETE' && path === '/v1/me/memory') {
        state = { ...state, global: [], scopes: [] };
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

  it('loads, adds, toggles, and clears user personalization memory', async () => {
    render(<PersonalizationSection theme={theme} apiHost="" apiPort="" canChat={true} />);
    expect(await screen.findByText(/Prefers visual Mermaid diagrams/)).toBeInTheDocument();
    expect(screen.getByText(/Mastered Chapter 1/)).toBeInTheDocument();

    const input = screen.getByLabelText('Add a preference note');
    fireEvent.change(input, { target: { value: 'Give two quiz questions per section' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText(/Give two quiz questions per section/)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Learn from my conversations'));
    await waitFor(() => expect(screen.getByLabelText('Learn from my conversations')).not.toBeChecked());

    fireEvent.click(screen.getByRole('button', { name: 'Clear all saved memory' }));
    await waitFor(() => expect(screen.queryByText(/Prefers visual Mermaid diagrams/)).toBeNull());
  });
});
