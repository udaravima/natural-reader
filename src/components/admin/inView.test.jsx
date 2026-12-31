import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';
import { AdminConsole } from './AdminConsole';
import { AssistantProfileSection } from './AssistantProfileSection';
import { ChatOptionsSection } from './ChatOptionsSection';
import { ConsoleShell } from './ConsoleShell';
import { DefaultsSection } from './DefaultsSection';
import { PhoneLinesSection } from './PhoneLinesSection';
import { TryProfile } from './TryProfile';
import PhoneLinesPage from '../phone/PhoneLinesPage';

/** What a press opens, and why a save was refused, are where the person who pressed can see them (December 2026). */

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const at = { theme, apiHost: 'h', apiPort: 1 };
const press = (name) => fireEvent.click(screen.getByRole('button', { name }));
/** The scroll and the focus come a moment after what they go to. */
const cameTo = (el) => waitFor(() => expect(shown.at(-1)).toBe(el));
const hasFocus = (role, name) => waitFor(() => expect(screen.getByRole(role, { name })).toHaveFocus());

let shown, routes;
beforeEach(() => {
  shown = [];
  routes = {};
  Element.prototype.scrollIntoView = function () { shown.push(this); };
  window.matchMedia = (q) => ({ matches: q === '(pointer: fine)', addEventListener() {}, removeEventListener() {} });
  window.confirm = vi.fn(() => true);
  apiFetch.mockImplementation(async (h, p, path, opts = {}) => {
    const reply = routes[`${opts.method ?? 'GET'} ${path}`];
    return reply ? reply(opts.body && JSON.parse(opts.body)) : json(404, {});
  });
});
afterEach(() => { cleanup(); delete Element.prototype.scrollIntoView; delete window.matchMedia; vi.restoreAllMocks(); });

describe('profiles', () => {
  const BASE = '/v1/admin/assistant/profiles';
  const profile = (id, name) => ({ id, name, description: '', backstory: '', text: `I am ${name}.`, enabled: true, isDefault: id === 'a', chats: 0, warnings: [] });
  const open = async () => {
    let profiles = [profile('a', 'Tutor'), profile('b', 'Critic')];
    const view = () => json(200, { houseRules: { text: 'Be kind.', maxChars: 2000 }, profiles, file: {}, maxChars: 8000, nameMaxChars: 60, descriptionMaxChars: 200 });
    routes[`GET ${BASE}`] = view;
    routes[`POST ${BASE}`] = (body) => { profiles = [...profiles, { ...profile('c', body.name), ...body }]; return view(); };
    routes[`PUT ${BASE}/b`] = (body) => { profiles = profiles.map((p) => (p.id === 'b' ? { ...p, ...body } : p)); return view(); };
    render(<AssistantProfileSection {...at} showToast={vi.fn()} />);
    await screen.findByRole('button', { name: 'Edit Critic' });
  };
  const editor = () => screen.getByRole('button', { name: 'Save profile' }).closest('[data-editor]');

  it('a new one opens right under its button, above the list, ready to type', async () => {
    await open();
    press('Add profile');
    expect(shown).toEqual([editor()]);
    expect(screen.getByLabelText('Profile name')).toHaveFocus();
    expect(editor().compareDocumentPosition(screen.getByRole('list', { name: 'Profiles' }))
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('pressing Add profile again shows the open one, with what was typed and no question', async () => {
    await open();
    press('Add profile');
    fireEvent.change(screen.getByLabelText('Profile name'), { target: { value: 'Cook' } });
    press('Add profile');
    expect(window.confirm).not.toHaveBeenCalled();
    expect(shown).toHaveLength(2);
    expect(screen.getByLabelText('Profile name')).toHaveValue('Cook');
  });

  it('Edit opens in the place of the profile that was pressed', async () => {
    await open();
    press('Edit Critic');
    expect(within(screen.getByRole('listitem', { name: 'Critic' })).getByRole('button', { name: 'Save profile' })).toBeInTheDocument();
    expect(shown).toEqual([editor()]);
    expect(screen.getByRole('heading', { name: 'Edit Critic' })).toHaveFocus();
  });

  it('Cancel goes back to the button that opened it', async () => {
    await open();
    press('Edit Critic');
    press('Cancel');
    expect(screen.getByRole('button', { name: 'Edit Critic' })).toHaveFocus();
    expect(shown.at(-1)).toBe(screen.getByRole('listitem', { name: 'Critic' }));
  });

  it('Save shows the profile that was made', async () => {
    await open();
    press('Add profile');
    fireEvent.change(screen.getByLabelText('Profile name'), { target: { value: 'Cook' } });
    fireEvent.change(screen.getByLabelText('Rules'), { target: { value: 'Cook.' } });
    press('Save profile');
    await hasFocus('button', 'Edit Cook');
    await cameTo(screen.getByRole('listitem', { name: 'Cook' }));
  });

  it('What the model receives comes into view when it opens', async () => {
    routes['POST /v1/admin/assistant/preview'] = () => json(200, { preview: 'You are Critic.' });
    await open();
    press('Edit Critic');
    press(/What the model receives/);
    await cameTo(await screen.findByText('You are Critic.'));
  });
});

describe('the answer of Try it', () => {
  const ask = async (top) => {
    routes['POST /v1/admin/assistant/sample'] = () => json(200, { reply: 'Hello, I am Ada.' });
    render(<TryProfile {...at} showToast={vi.fn()} models={[{ id: 'm', name: 'm', local: true }]} name="Ada" backstory="" text="Be calm." />);
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top, bottom: top + 200 });
    press('Try it');
    return screen.findByText('Hello, I am Ada.');
  };

  it('comes into view', async () => {
    const reply = await ask(700);
    await waitFor(() => expect(shown).toEqual([reply]));
  });

  it('leaves someone alone who has gone back to the rules', async () => {
    await ask(window.innerHeight + 300);
    await new Promise((done) => setTimeout(done, 50));
    expect(shown).toEqual([]);
  });
});

describe('fold-outs in the console', () => {
  it('one that a person opens comes into view', () => {
    render(
      <ConsoleShell theme={theme} sections={[{ id: 'people', label: 'People' }]} active="people" onSelect={() => {}} onBack={() => {}}>
        <details data-testid="ana"><summary>Manage Ana</summary>Roles</details>
      </ConsoleShell>,
    );
    const ana = screen.getByTestId('ana');
    fireEvent.click(screen.getByText('Manage Ana'));
    ana.open = true;
    fireEvent(ana, new Event('toggle'));
    expect(shown).toContain(ana);
  });
});

describe('Open on the Overview', () => {
  it('lands on the setting the check is about', async () => {
    routes['GET /v1/admin/overview'] = () => json(200, { totals: null, checks: [
      { id: 'voice_input', state: 'off', title: 'Voice input', summary: 'Off.', section: 'chat' }] });
    routes['GET /v1/admin/chat-options'] = () => json(200, { web_search: 'ask', source: 'default', searxng: true, voice_input: false, voice_source: 'default' });
    render(<AdminConsole {...at} currentUserId="me" onBack={() => {}} showToast={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Open Chat' }));
    const setting = (await screen.findByRole('group', { name: 'Voice input' })).closest('[data-check]');
    await waitFor(() => expect(shown.at(-1)).toBe(setting));
    expect(setting).toHaveFocus();
  });
});

describe('a refused save', () => {
  const line = { id: 'l1', name: 'Front desk', enabled: false, can: { manage: true }, profile: null, project: null, model: 'm', voice: { engine: 'kokoro', voice: 'af_heart', accent: null },
    greeting: 'Hello', maxCallS: 600, maxCalls: 2, dailyTokens: null, callsToday: 0, transcripts: 0, access: null, projectAccess: true, extension: '810', managers: [], closedReason: null, snippet: '' };
  const voice = { engine: 'kokoro', label: 'Kokoro', voices: ['af_heart'] };
  const refused = () => json(409, { detail: { error: 'x', message: 'Extension 810 is taken.' } });

  it('of a phone line says why beside Save, in view, and Edit and Back move the focus', async () => {
    routes['GET /v1/admin/phone/lines'] = () => json(200, [line]);
    routes['GET /v1/admin/phone/lines/l1'] = () => json(200, line);
    routes['GET /v1/admin/phone/lines/l1/calls'] = () => json(200, []);
    routes['GET /v1/admin/phone/voices'] = () => json(200, { engines: [voice] });
    routes['PATCH /v1/admin/phone/lines/l1'] = refused;
    render(<PhoneLinesSection {...at} showToast={vi.fn()} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Front desk' }));
    await hasFocus('heading', 'Edit line');
    fireEvent.change(screen.getByLabelText('Welcome message'), { target: { value: 'Good day' } });
    press('Save line');
    const why = await screen.findByRole('alert');
    expect(why).toHaveTextContent('Extension 810 is taken.');
    await cameTo(why);
    expect(screen.getByLabelText('Line is on').compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    press('Back to the lines');
    expect(screen.getByRole('button', { name: 'Edit Front desk' })).toHaveFocus();
  });

  it('of a line someone manages says why beside Save, in view', async () => {
    routes['GET /v1/phone/lines'] = () => json(200, [line]);
    routes['GET /v1/phone/lines/l1/calls'] = () => json(200, []);
    routes['PATCH /v1/phone/lines/l1'] = refused;
    render(<PhoneLinesPage {...at} showToast={vi.fn()} onBack={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Welcome message'), { target: { value: 'Good day' } });
    press('Save line');
    const why = await screen.findByRole('alert');
    await cameTo(why);
    expect(screen.getByLabelText('Line is on').compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  const down = () => json(503, { detail: { error: 'db_unavailable', message: 'The database is unavailable.' } });

  it('of the defaults is told in words', async () => {
    const showToast = vi.fn();
    routes['GET /v1/admin/defaults'] = () => json(200, { values: { chatAutoTts: false, playbackSpeed: 1 }, choices: {}, choice_labels: {}, overridden: [] });
    routes['PUT /v1/admin/defaults'] = down;
    render(<DefaultsSection {...at} showToast={showToast} />);
    fireEvent.click((await screen.findAllByRole('checkbox'))[0]);
    press(/^Save/);
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("That didn't work: The database is unavailable.", 5000));
  });

  it('of a chat option is told in words', async () => {
    const showToast = vi.fn();
    routes['GET /v1/admin/chat-options'] = () => json(200, { web_search: 'ask', source: 'default', searxng: true });
    routes['PUT /v1/admin/chat-options'] = down;
    render(<ChatOptionsSection {...at} showToast={showToast} />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Off' }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith("That didn't work: The database is unavailable.", 5000));
  });
});
