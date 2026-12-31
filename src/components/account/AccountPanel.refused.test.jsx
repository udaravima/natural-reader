import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';
import { AccountPanel } from './AccountPanel';

afterEach(() => { cleanup(); delete Element.prototype.scrollIntoView; });

it('a token that could not be revoked says so where it can be seen, every time', async () => {
  const shown = [];
  Element.prototype.scrollIntoView = function () { shown.push(this.textContent); };
  apiFetch.mockImplementation(async (h, p, path, opts) => (opts?.method === 'DELETE'
    ? { ok: false, status: 503, json: async () => ({}) }
    : { ok: true, status: 200, json: async () => [{ id: 't1', name: 'laptop', scopes: [], expires_at: null, last_used_at: null }] }));
  render(<AccountPanel theme={{}} apiHost="h" apiPort={1} user={{ email: 'reader@example.org', role: 'member', capabilities: ['reader'] }} />);
  const revoke = await screen.findByRole('button', { name: 'Revoke' });
  fireEvent.click(revoke);
  await waitFor(() => expect(shown).toEqual(['Could not revoke token']));
  fireEvent.click(revoke);
  await waitFor(() => expect(shown).toHaveLength(2));
});
