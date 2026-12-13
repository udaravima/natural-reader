import { expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { apiFetch } from '../../utils/apiFetch';
import MediaSettings from './MediaSettings';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));

it('saves an image provider for just the selected profile', async () => {
  const settings = { image: '', audio: '', video: '', daily: 5, parallel: 1, profiles: null };
  const saved = { ...settings, image: 'studio', profiles: ['clara'] };
  apiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({
    settings, providers: [{ name: 'studio', kind: 'image', local: true }],
    profiles: [{ id: 'clara', name: 'Clara' }],
  }) }).mockResolvedValueOnce({ ok: true, json: async () => saved });
  const toast = vi.fn();
  render(<MediaSettings theme={{}} showToast={toast} />);
  fireEvent.change(await screen.findByRole('combobox', { name: /Image provider/ }), { target: { value: 'studio' } });
  fireEvent.click(screen.getByLabelText(/Allow all profiles/));
  fireEvent.click(screen.getByLabelText('Clara'));
  fireEvent.click(screen.getByText('Save media settings'));
  await waitFor(() => expect(toast).toHaveBeenCalledWith('Media settings saved.', 3000));
  expect(apiFetch.mock.calls[1][3].method).toBe('PUT');
  expect(JSON.parse(apiFetch.mock.calls[1][3].body)).toEqual(saved);
});
