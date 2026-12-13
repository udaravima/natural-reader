import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { AssistantProfileSection } from './AssistantProfileSection';
import { apiFetch } from '../../utils/apiFetch';

vi.mock('../../utils/apiFetch', () => ({
  apiFetch: vi.fn(),
}));

const theme = {
  bg: '', bgSecondary: '', border: '', text: '', textSecondary: '', textMuted: '',
};

describe('AssistantProfileSection — 4 task modes, web override, and adaptive personalization', () => {
  let sent;
  let profiles;

  beforeEach(() => {
    sent = [];
    profiles = [
      {
        id: 'p-lib', name: 'The Librarian', description: 'Built-in QA', text: '', backstory: '',
        mode: 'librarian', webMode: null, personalize: false, defaultModel: null,
        enabled: true, isDefault: true, builtin: true, chats: 0, warnings: [],
      },
    ];
    apiFetch.mockReset();
    apiFetch.mockImplementation(async (_h, _p, path, init = {}) => {
      const method = init.method || 'GET';
      const body = init.body ? JSON.parse(init.body) : null;
      sent.push({ method, path, body });
      if (path === '/v1/settings/helper') return { ok: true, json: async () => ({ on: true }) };
      if (path === '/v1/inference/models') {
        return { ok: true, json: async () => ({ models: [{ id: 'ollama:gemma4:e4b', name: 'gemma4:e4b', local: true }] }) };
      }
      if (method === 'POST' && path === '/v1/admin/assistant/draft') {
        return {
          ok: true,
          json: async () => ({
            name: 'Prof. Lin',
            description: 'Guides you through chapters with examples',
            backstory: 'You are a calm physics tutor.',
            text: '- Read the section pages before explaining.\n- Check understanding.',
            warnings: [],
          }),
        };
      }
      if (method === 'POST' && path === '/v1/admin/assistant/profiles') {
        profiles = [
          ...profiles,
          {
            id: 'p-tutor', ...body, enabled: true, isDefault: false, builtin: false, chats: 0, warnings: [],
          },
        ];
      }
      return {
        ok: true,
        json: async () => ({
          houseRules: { text: '', maxChars: 2000, warnings: [] },
          profiles,
          file: { configured: false, inUse: false, text: '' },
          maxChars: 8000,
          backstoryMaxChars: 6000,
          nameMaxChars: 60,
          descriptionMaxChars: 200,
          placeholders: ['date', 'app', 'profile'],
          modes: ['librarian', 'guide', 'analyst', 'open'],
        }),
      };
    });
  });

  it('explains the basics and flags conflicting instructions while editing', async () => {
    render(<AssistantProfileSection theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add profile' }));
    expect(screen.getByText('Profile basics').closest('details').open).toBe(true);
    const rules = screen.getByLabelText('Rules');
    fireEvent.change(rules, { target: { value: 'Greet them. Always answer in English.' } });
    expect(screen.getByText(/Check the English restriction/)).toBeTruthy();
    expect(screen.getByText(/Check the call opening/)).toBeTruthy();
    fireEvent.change(rules, { target: { value: 'Speak warmly.' } });
    expect(screen.queryByText(/Check the English restriction|Check the call opening/)).toBeNull();
  });

  it('drafts and saves an adaptive Tutor / Guide profile with auto web search', async () => {
    render(<AssistantProfileSection theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Add profile' }));

    fireEvent.change(screen.getByLabelText('Task mode'), { target: { value: 'guide' } });
    fireEvent.change(screen.getByLabelText('Profile web search'), { target: { value: 'auto' } });
    fireEvent.click(screen.getByLabelText('Learn and adapt to each person'));

    fireEvent.change(screen.getByLabelText('Describe the character'), {
      target: { value: 'A physics tutor who scaffolds problems step by step' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate' }));

    await waitFor(() => expect(screen.getByLabelText('Profile name').value).toBe('Prof. Lin'));
    const draftCall = sent.find((c) => c.path === '/v1/admin/assistant/draft');
    expect(draftCall.body.mode).toBe('guide');

    fireEvent.click(screen.getByRole('button', { name: 'Save profile' }));
    await waitFor(() => expect(sent.some((c) => c.method === 'POST' && c.path === '/v1/admin/assistant/profiles')).toBe(true));

    const saveCall = sent.find((c) => c.method === 'POST' && c.path === '/v1/admin/assistant/profiles');
    expect(saveCall.body).toMatchObject({
      name: 'Prof. Lin',
      mode: 'guide',
      webMode: 'auto',
      personalize: true,
    });

    expect(await screen.findByText('Tutor / Guide')).toBeTruthy();
    expect(screen.getByText('Adaptive')).toBeTruthy();
  });
});
