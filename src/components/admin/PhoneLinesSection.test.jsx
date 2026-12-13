import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, cleanup, act } from '@testing-library/react';
import { PhoneLinesSection } from './PhoneLinesSection';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = { bg: '', bgSecondary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const refuse = (status, reason, message) => json(status, { detail: { error: reason, reason, message } });

const SNIPPET = 'exten => 810,1,Answer()\n same => n,AudioSocket(line-1,192.0.2.10:9092)\n same => n,Hangup()';

const line = (over = {}) => ({
  id: 'line-1', name: 'Front desk', enabled: true,
  profile: { id: 'pr-1', name: 'The Librarian' }, project: { id: 'p-1', name: 'Product docs' },
  model: 'ollama:llama3', voice: { engine: 'kokoro', voice: 'af_heart', accent: null }, language: 'en',
  greeting: "Hello, you've reached Front desk. I'm an automated assistant. How can I help?",
  maxCallS: 600, maxCalls: 2, dailyTokens: null, callsToday: 3, lastCallAt: '2026-11-21T14:02:00Z',
  transcripts: 2, access: 'anyone', projectAccess: true, extension: '810', managers: [], attachedBy: null, attachedAt: null,
  closedReason: null, snippet: SNIPPET, ...over,
});

const ANA = '3f1c2b9e-5d84-4c6a-9a51-0e7a6b1d2c11';
const BEN = '8a7d6e5f-4b3c-4d2e-8f1a-9b0c1d2e3f44';

const call = (over = {}) => ({
  id: 'call-1', startedAt: '2026-11-21T14:02:00Z', endedAt: '2026-11-21T14:04:31Z', lengthS: 151, endReason: 'caller',
  turns: 4, slowestFirstSoundS: 2.9, transcript: true, ...over,
});

const VOICES = { engines: [
  { engine: 'kokoro', label: 'Kokoro', voices: ['af_heart', 'bm_george'] },
  { engine: 'chirp', label: 'Chirp 3 HD', voices: ['Aoede', 'Charon'], accents: [{ code: 'en-US', label: 'American' }, { code: 'en-GB', label: 'British' }] },
] };

// The server, as far as these tests need it: mutable lines, calls, and a log of what was sent.
function mount({ lines = [line()], calls = [call()], status = { listening: true, pbx_address: '192.0.2.10:9092', allow: ['192.0.2.1'], active: 0 },
  extra, props = {} } = {}) {
  const state = { lines: lines.map((l) => ({ ...l })), calls: calls.map((c) => ({ ...c })), sent: [] };
  apiFetch.mockImplementation(async (h, p, path, opts = {}) => {
    const method = opts.method ?? 'GET';
    const answered = extra?.(path, opts, state);
    if (answered) return answered;
    if (path === '/v1/admin/phone/status') return json(200, status);
    if (path === '/v1/admin/phone/voices') return json(200, VOICES);
    if (path === '/v1/admin/phone/lines' && method === 'GET') return json(200, state.lines);
    if (/^\/v1\/admin\/phone\/lines\/[^/]+$/.test(path) && method === 'GET') {
      state.reads = (state.reads ?? 0) + 1;
      const found = (state.fresh ?? state.lines).find((l) => l.id === path.split('/').pop());
      return found ? json(200, found) : refuse(404, 'not_found', "This phone line doesn't exist.");
    }
    if (path === '/v1/admin/phone/lines' && method === 'POST') {
      const body = JSON.parse(opts.body);
      state.sent.push({ method, path, body });
      const made = line({ id: 'line-new', enabled: body.enabled, name: body.name, model: body.model, voice: { accent: null, ...body.voice },
        greeting: body.greeting, profile: null, project: body.projectId ? { id: body.projectId, name: 'Product docs' } : null,
        callsToday: 0, lastCallAt: null, transcripts: 0, access: body.projectId ? true : null, snippet: SNIPPET.replace('line-1', 'line-new') });
      state.lines.push(made);
      return json(201, made);
    }
    if (/^\/v1\/admin\/phone\/lines\/[^/]+$/.test(path) && method === 'PATCH') {
      const body = JSON.parse(opts.body);
      state.sent.push({ method, path, body });
      const id = path.split('/').pop();
      const at = state.lines.findIndex((l) => l.id === id);
      state.lines[at] = { ...state.lines[at], ...(body.name && { name: body.name }), ...('enabled' in body && { enabled: body.enabled }),
        ...(body.greeting && { greeting: body.greeting }), ...(body.voice && { voice: { accent: null, ...body.voice } }),
        ...('callerProjects' in body && { callerProjects: body.callerProjects }),
        ...('extension' in body && { extension: body.extension }),
        ...(body.managers && { managers: body.managers.map((id) => ({ id, name: id === ANA ? 'Ana Perera' : 'Ben Silva' })) }) };
      return json(200, state.lines[at]);
    }
    if (/\/access$/.test(path) && method === 'POST') {
      state.sent.push({ method, path });
      const id = path.split('/')[5];
      const at = state.lines.findIndex((l) => l.id === id);
      state.lines[at] = { ...state.lines[at], projectAccess: true };
      return json(200, state.lines[at]);
    }
    if (/^\/v1\/admin\/phone\/lines\/[^/]+$/.test(path) && method === 'DELETE') {
      state.sent.push({ method, path });
      const id = path.split('/').pop();
      state.lines = state.lines.filter((l) => l.id !== id);
      return json(200, { transcripts: 2 });
    }
    if (/\/calls$/.test(path)) return json(200, state.calls);
    if (/\/clips\/greeting$/.test(path)) return { ok: true, status: 200, blob: async () => new Blob(['RIFF'], { type: 'audio/wav' }) };
    if (/^\/v1\/admin\/phone\/calls\/[^/]+$/.test(path) && method === 'GET') {
      return json(200, { ...call(), lineId: 'line-1', stats: [], messages: [
        { id: 'm1', role: 'assistant', content: 'Hello, you called the front desk.', timestamp: 't', status: 'complete', finishReason: 'stop' },
        { id: 'm2', role: 'user', content: 'What are your opening hours?', timestamp: 't', status: 'complete', finishReason: null },
      ] });
    }
    if (/^\/v1\/admin\/phone\/calls\/[^/]+$/.test(path) && method === 'DELETE') {
      state.sent.push({ method, path });
      state.lines = state.lines.map((l) => ({ ...l, transcripts: Math.max(0, l.transcripts - 1) }));
      state.calls = [];
      return json(200, { transcripts: 1 });
    }
    if (path.startsWith('/v1/users/lookup')) {
      return json(200, [{ id: ANA, name: 'Ana Perera', username: 'ana', status: 'active' }, { id: BEN, name: 'Ben Silva', username: 'ben', status: 'active' }]);
    }
    if (path === '/v1/inference/models') {
      return json(200, { models: [{ id: 'ollama:llama3', name: 'Llama 3', local: true }, { id: 'ollama:gemma', name: 'Gemma', local: true }] });
    }
    return json(404, {});
  });
  const all = { theme, apiHost: '', apiPort: '', showToast: vi.fn(), onDirtyChange: vi.fn(), ...props };
  render(<PhoneLinesSection {...all} />);
  return { state, props: all };
}

const choose = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const editFirst = async () => fireEvent.click(await screen.findByRole('button', { name: 'Edit Front desk' }));

// What a test replaces on the shared globals, put back after it.
const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');

describe('PhoneLinesSection', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
    if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
    else delete navigator.clipboard;
  });

  it('lists lines with profile, project and calls today', async () => {
    mount();
    const card = (await screen.findByText('Front desk')).closest('[data-line]');
    expect(within(card).getByText('On')).toBeTruthy();
    expect(within(card).getByText('The Librarian · Product docs')).toBeTruthy();
    expect(within(card).getByText(/3 calls today/)).toBeTruthy();
    expect(screen.getByText(/Listening for your phone system at 192\.0\.2\.10:9092 · 0 calls now/)).toBeTruthy();
  });

  it('says what to do when there are no lines yet', async () => {
    mount({ lines: [] });
    expect(await screen.findByText(/No phone lines yet/)).toBeTruthy();
  });

  it('shows the snippet with the line id and the PBX address', async () => {
    mount();
    await editFirst();
    const snippet = await screen.findByTestId('phone-snippet');
    expect(snippet.textContent).toContain('AudioSocket(line-1,192.0.2.10:9092)');
    expect(screen.getByText('Pick any free extension. The id is this line\'s.')).toBeTruthy();
  });

  it('copies the snippet', async () => {
    const writeText = vi.fn().mockResolvedValue();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const { props } = mount();
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Copy' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(SNIPPET));
    expect(props.showToast).toHaveBeenCalledWith(expect.stringMatching(/copied/i), expect.anything());
  });

  it('says how to turn the listener on when it is off', async () => {
    mount({ lines: [line({ snippet: null })], status: { listening: false, pbx_address: null, allow: [], active: 0 } });
    await editFirst();
    expect(await screen.findByText('The phone listener is off. Set PHONE_AUDIOSOCKET_LISTEN and PHONE_AUDIOSOCKET_ALLOW, then restart.')).toBeTruthy();
    expect(screen.queryByTestId('phone-snippet')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy' })).toBeNull();
  });

  it('says how to set the PBX address when the listener is on but has none to give', async () => {
    mount({ lines: [line({ snippet: null })], status: { listening: true, pbx_address: null, allow: [], active: 0 } });
    await editFirst();
    expect(await screen.findByText('Set PHONE_PBX_ADDRESS to the address your phone system dials, then restart.')).toBeTruthy();
    expect(screen.queryByTestId('phone-snippet')).toBeNull();
  });

  it('can keep the help question until after verification', async () => {
    mount();
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Use introduction only' }));
    expect(screen.getByLabelText('Welcome message').value).toBe("Hello, you've reached Front desk. I'm an automated assistant.");
  });

  it('plays the welcome from the clip endpoint', async () => {
    const created = []; const played = [];
    class FakeAudio {
      constructor(src) { this.src = src; created.push(this); }
      play() { played.push(this.src); return Promise.resolve(); }
    }
    vi.stubGlobal('Audio', FakeAudio);
    URL.createObjectURL = vi.fn(() => 'blob:welcome');
    URL.revokeObjectURL = vi.fn();
    mount();
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Hear the welcome' }));
    await waitFor(() => expect(played).toEqual(['blob:welcome']));
    expect(apiFetch.mock.calls.some(([, , p]) => p === '/v1/admin/phone/lines/line-1/clips/greeting')).toBe(true);
    created[0].onended();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:welcome');
  });

  it('disables the welcome while the welcome or voice has unsaved changes, and says why', async () => {
    mount();
    await editFirst();
    const hear = await screen.findByRole('button', { name: 'Hear the welcome' });
    expect(hear.disabled).toBe(false);
    fireEvent.change(screen.getByLabelText('Welcome message'), { target: { value: 'Hi there.' } });
    expect(hear.disabled).toBe(true);
    expect(screen.getByText('Save to hear the new welcome.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Welcome message'), { target: { value: line().greeting } });
    expect(hear.disabled).toBe(false);
    choose('Voice', 'bm_george');
    expect(hear.disabled).toBe(true);
  });

  it('cannot play the welcome of a line that is not saved yet', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    expect((await screen.findByRole('button', { name: 'Hear the welcome' })).disabled).toBe(true);
    expect(screen.getByText('Save to hear the new welcome.')).toBeTruthy();
  });

  it('prefills a new line\'s welcome with its name, until the admin edits the welcome', async () => {
    mount();
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    const welcome = await screen.findByLabelText('Welcome message');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Spa' } });
    expect(welcome.value).toBe("Hello, you've reached Spa. I'm an automated assistant. How can I help?");
    fireEvent.change(welcome, { target: { value: 'Welcome to the spa.' } });
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Spa line' } });
    expect(welcome.value).toBe('Welcome to the spa.');
  });

  it('a new line opened before the voices arrive takes the first voice when they do, and saves with it', async () => {
    let release;
    const late = new Promise((resolve) => { release = () => resolve(json(200, VOICES)); });
    const { state } = mount({ extra: (path) => (path === '/v1/admin/phone/voices' ? late : undefined) });
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Spa' } });
    await waitFor(() => expect(within(screen.getByLabelText('Model')).getByRole('option', { name: 'Gemma' })).toBeTruthy());
    // No voice yet: Save waits, and says why, instead of sending a line the server refuses.
    expect(screen.getByText(/Pick a voice/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save line' }).disabled).toBe(true);
    release();
    await waitFor(() => expect(screen.getByLabelText('Voice').value).toBe('af_heart'));
    expect(screen.queryByText(/Pick a voice/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body.voice).toEqual({ engine: 'kokoro', voice: 'af_heart' });
  });

  it('a new line whose voices never arrive cannot be saved, and says why', async () => {
    mount({ extra: (path) => (path === '/v1/admin/phone/voices' ? json(500, {}) : undefined) });
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Spa' } });
    await waitFor(() => expect(within(screen.getByLabelText('Model')).getByRole('option', { name: 'Gemma' })).toBeTruthy());
    expect(screen.getByText(/Pick a voice/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save line' }).disabled).toBe(true);
  });

  it('creates a line with an extension and managers, and no project picker', async () => {
    const { state } = mount();
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Spa' } });
    expect(screen.queryByLabelText('Knows')).toBeNull();
    expect(screen.queryByLabelText('Answers as')).toBeNull();
    fireEvent.change(screen.getByLabelText('Extension'), { target: { value: '810' } });
    fireEvent.change(screen.getByLabelText('Find a manager'), { target: { value: 'ana' } });
    fireEvent.click(await screen.findByRole('button', { name: /Ana Perera/ }));
    expect(screen.getByText('Ana Perera')).toBeTruthy();
    await waitFor(() => expect(within(screen.getByLabelText('Model')).getByRole('option', { name: 'Gemma' })).toBeTruthy());
    choose('Model', 'ollama:gemma');
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toMatchObject({
      name: 'Spa', enabled: false, extension: '810', managers: [ANA], model: 'ollama:gemma',
      voice: { engine: 'kokoro', voice: 'af_heart' }, maxCallS: 600, maxCalls: 2, dailyTokens: null,
      greeting: "Hello, you've reached Spa. I'm an automated assistant. How can I help?",
    });
    expect(state.sent[0].body).not.toHaveProperty('projectId');
    expect(state.sent[0].body).not.toHaveProperty('profileId');
    // saved: now it can be heard, but it can't be switched on until a project is on it
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hear the welcome' }).disabled).toBe(false));
    expect(screen.getByLabelText('Line is on').disabled).toBe(true);
  });

  it('sends the whole manager set when one is removed, and only that', async () => {
    const { state } = mount({ lines: [line({ managers: [{ id: ANA, name: 'Ana Perera' }, { id: BEN, name: 'Ben Silva' }] })] });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Ana Perera' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ managers: [BEN] });
  });

  it('says how a project gets on a line', async () => {
    mount({ lines: [line({ project: null, projectAccess: null, profile: null, access: 'verified', enabled: false })] });
    await editFirst();
    expect(await screen.findByText("No project yet. A manager who maintains a project puts it on this line from the project's page.")).toBeTruthy();
  });

  it("shows an attached line's access and profile read-only", async () => {
    mount({ lines: [line({ access: 'verified' })] });
    await editFirst();
    expect(await screen.findByText('Product docs · Verified users only · answers as The Librarian')).toBeTruthy();
    expect(screen.queryByText('Anyone who calls this line hears answers drawn from this project.')).toBeNull();
    cleanup();
    mount({ lines: [line({ access: 'anyone', profile: null })] });
    await editFirst();
    expect(await screen.findByText('Product docs · Anyone may call · answers as Default profile')).toBeTruthy();
    expect(screen.getByText('Anyone who calls this line hears answers drawn from this project.')).toBeTruthy();
    expect(screen.queryByLabelText('Knows')).toBeNull();
  });

  it('lets an admin enable voice project selection only for verified lines', async () => {
    const { state } = mount({ lines: [line({ access: 'verified' })] });
    await editFirst();
    const option = await screen.findByLabelText('Let verified callers choose a project by voice');
    expect(option.checked).toBe(false);
    fireEvent.click(option);
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent.at(-1)?.body).toEqual({ callerProjects: true }));
    cleanup();
    mount();
    await editFirst();
    expect(screen.queryByLabelText('Let verified callers choose a project by voice')).toBeNull();
  });

  it('names the extension clash', async () => {
    mount({ extra: (path, opts) => (opts?.method === 'PATCH'
      ? refuse(409, 'extension_taken', 'Extension 8101 is already another line\'s.') : undefined) });
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Extension'), { target: { value: '8101' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    expect((await screen.findByRole('alert')).textContent).toContain("Extension 8101 is already another line's.");
  });

  it('refuses an extension that is not digits before sending anything', async () => {
    const { state } = mount();
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Extension'), { target: { value: '81x' } });
    expect(screen.getByText('Extension must be digits only, up to 15.')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Save line' }).disabled).toBe(true);
    expect(state.sent).toEqual([]);
  });

  it('shows a verified call by its caller, with no transcript', async () => {
    mount({ calls: [call({ transcript: false, caller: { id: ANA, name: 'Ana Perera' } })] });
    await editFirst();
    const row = (await screen.findByText('Ana Perera · verified')).closest('[data-call]');
    expect(within(row).queryByRole('button', { name: 'Transcript' })).toBeNull();
    expect(within(row).getByText('Only Ana Perera can read this call, in their own chat history.')).toBeTruthy();
  });

  it('keeps Kokoro\'s voices to the ones /voices gave, and shows Chirp\'s accent', async () => {
    const { state } = mount();
    await editFirst();
    const voice = await screen.findByLabelText('Voice');
    expect(within(voice).getAllByRole('option').map((o) => o.value)).toEqual(['af_heart', 'bm_george']);
    choose('Voice engine', 'chirp');
    expect(within(screen.getByLabelText('Voice')).getAllByRole('option').map((o) => o.value)).toEqual(['Aoede', 'Charon']);
    choose('English accent', 'en-GB');
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ voice: { engine: 'chirp', voice: 'Aoede', accent: 'en-GB' } });
  });

  it('sends only what changed on an edit', async () => {
    const { state } = mount();
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.change(screen.getByLabelText('Longest call (minutes)'), { target: { value: '15' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ name: 'Reception', maxCallS: 900 });
  });

  it('reports unsaved changes to the console', async () => {
    const { props } = mount();
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(true));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Front desk' } });
    await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(false));
  });

  it('shows the engine\'s own reason when a save fails with 502', async () => {
    mount({ extra: (path, opts) => (opts?.method === 'PATCH' ? refuse(502, 'voice_failed', 'Google said the voice quota is used up.') : undefined) });
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Google said the voice quota is used up.');
    expect(alert.textContent).not.toContain('Something went wrong on the server');
  });

  it.each([
    [409, 'line_changed', 'This line was changed by someone else meanwhile. Load it again and retry.'],
    [422, 'model_not_allowed', "That model isn't available on this server."],
    [422, 'no_project', 'A line needs a project before it can be switched on.'],
    [409, 'call_in_progress', 'A call is in progress on this line. Try again when it has ended.'],
  ])('shows the API\'s words for %s %s', async (status, reason, message) => {
    mount({ extra: (path, opts) => (opts?.method === 'PATCH' ? refuse(status, reason, message) : undefined) });
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    expect((await screen.findByRole('alert')).textContent).toContain(message);
  });

  it('shows the calls, newest first as the API gives them, and opens a transcript', async () => {
    mount();
    await editFirst();
    const row = (await screen.findByText('caller hung up')).closest('[data-call]');
    expect(within(row).getByText('2 m 31 s')).toBeTruthy();
    expect(within(row).getByText('4 turns')).toBeTruthy();
    expect(within(row).getByText('slowest 2.9 s')).toBeTruthy();
    fireEvent.click(within(row).getByRole('button', { name: 'Transcript' }));
    expect(await screen.findByText('What are your opening hours?')).toBeTruthy();
    expect(screen.getByText('Hello, you called the front desk.')).toBeTruthy();
    // the caller's words come after the greeting: order is the API's
    const text = screen.getByTestId('phone-transcript').textContent;
    expect(text.indexOf('Hello, you called')).toBeLessThan(text.indexOf('What are your'));
  });

  it('has no Transcript button for a call without one', async () => {
    mount({ calls: [call({ transcript: false, endReason: 'busy', turns: 0, slowestFirstSoundS: null })] });
    await editFirst();
    await screen.findByText('line was busy');
    expect(screen.queryByRole('button', { name: 'Transcript' })).toBeNull();
  });

  it('deletes a call after asking', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { state } = mount();
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete call' }));
    expect(confirm).toHaveBeenCalledWith(expect.stringMatching(/transcript/));
    await waitFor(() => expect(state.sent).toEqual([{ method: 'DELETE', path: '/v1/admin/phone/calls/call-1' }]));
    await waitFor(() => expect(screen.queryByText('caller hung up')).toBeNull());
  });

  it('asks before delete and names the transcripts lost', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { state } = mount();
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Delete Front desk and its 2 call transcripts?'));
    expect(state.sent).toEqual([]);   // said no: nothing was sent
  });

  it('deletes the line when the admin says yes, and goes back to the list', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { state, props } = mount();
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(state.sent).toEqual([{ method: 'DELETE', path: '/v1/admin/phone/lines/line-1' }]));
    expect(await screen.findByText(/No phone lines yet/)).toBeTruthy();
    expect(props.showToast).toHaveBeenCalled();
  });

  it('shows a refused delete in the API\'s words', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    mount({ extra: (path, opts) => (opts?.method === 'DELETE' ? refuse(409, 'call_in_progress', 'A call is in progress on this line. Try again when it has ended.') : undefined) });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Delete line' }));
    expect((await screen.findByRole('alert')).textContent).toContain('A call is in progress on this line.');
  });

  it('offers to give access again only when the line has lost it', async () => {
    const { state } = mount({ lines: [line({ projectAccess: false })] });
    await editFirst();
    expect(await screen.findByText('No access to Product docs')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Give it access again' }));
    await waitFor(() => expect(state.sent).toEqual([{ method: 'POST', path: '/v1/admin/phone/lines/line-1/access' }]));
    await waitFor(() => expect(screen.queryByText('No access to Product docs')).toBeNull());
    expect(screen.queryByRole('button', { name: 'Give it access again' })).toBeNull();
  });

  it('shows no access button when access is fine, or when the line has no project', async () => {
    mount({ lines: [line({ project: null, projectAccess: null, enabled: false })] });
    await editFirst();
    await screen.findByLabelText('Name');
    expect(screen.queryByRole('button', { name: 'Give it access again' })).toBeNull();
    expect(screen.queryByText(/No access to/)).toBeNull();
    cleanup();
    mount();   // access is fine
    await editFirst();
    await screen.findByLabelText('Name');
    expect(screen.queryByRole('button', { name: 'Give it access again' })).toBeNull();
    expect(screen.queryByText(/No access to/)).toBeNull();
  });

  it('shows a refused restore in the API\'s words', async () => {
    mount({ lines: [line({ projectAccess: false })],
      extra: (path) => (path.endsWith('/access') ? refuse(403, 'insufficient_role', 'Only Maintainers or Owners can do that.') : undefined) });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Give it access again' }));
    expect((await screen.findByRole('alert')).textContent).toContain('Only Maintainers or Owners can do that.');
  });

  it('says so when the lines cannot be loaded, with a Retry', async () => {
    let fail = true;
    mount({ extra: (path, opts) => (path === '/v1/admin/phone/lines' && (opts?.method ?? 'GET') === 'GET' && fail ? json(500, {}) : undefined) });
    expect((await screen.findByRole('alert')).textContent).toMatch(/Could not load/);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Front desk')).toBeTruthy();
  });

  // ---- fix round 1 (R12.8) ----

  it('shows saved values the server no longer offers, and a rename sends only the name', async () => {
    const gone = line({ project: { id: 'p-9', name: 'Old project' }, model: 'ollama:gone', profile: { id: 'pr-9', name: 'Retired' },
      voice: { engine: 'chirp', voice: 'Zephyr', accent: 'en-GB' } });
    const { state } = mount({ lines: [gone], extra: (path) => (path === '/v1/admin/phone/voices'
      ? json(200, { engines: [VOICES.engines[0]] }) : undefined) });
    await editFirst();
    await waitFor(() => expect(screen.getByLabelText('Model').value).toBe('ollama:gone'));
    expect(screen.getByLabelText('Voice engine').value).toBe('chirp');
    expect(screen.getByLabelText('Voice').value).toBe('Zephyr');
    expect(screen.getByLabelText('English accent').value).toBe('en-GB');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ name: 'Reception' });
    // moving off the dropped engine, and back to the saved one, both work
    choose('Voice engine', 'kokoro');
    expect(screen.getByLabelText('Voice').value).toBe('af_heart');
    choose('Voice engine', 'chirp');
    expect(screen.getByLabelText('Voice engine').value).toBe('chirp');
  });

  it('reads the line again on Edit, so the delete prompt and a lost access are current', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const { state } = mount();
    state.fresh = [line({ transcripts: 5, projectAccess: false })];   // changed since the list was read
    await editFirst();
    expect(await screen.findByText('No access to Product docs')).toBeTruthy();
    state.fresh = [line({ transcripts: 7, projectAccess: false })];   // and again before the question
    fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(confirm).toHaveBeenCalledWith('Delete Front desk and its 7 call transcripts?'));
  });

  it('offers "Load it again" after line_changed, and the form is made from the fresh line', async () => {
    const { state } = mount({ extra: (path, opts) => (opts?.method === 'PATCH'
      ? refuse(409, 'line_changed', 'This line was changed by someone else meanwhile. Load it again and retry.') : undefined) });
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Mine' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    state.fresh = [line({ name: 'Theirs' })];
    fireEvent.click(await screen.findByRole('button', { name: 'Load it again' }));
    await waitFor(() => expect(screen.getByLabelText('Name').value).toBe('Theirs'));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('reloads the calls with Refresh, and drops the transcript count after deleting a call', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    const { state } = mount();
    await editFirst();
    await screen.findByText('caller hung up');
    state.calls = [call(), call({ id: 'call-2', endReason: 'idle' })];
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect(await screen.findByText('no one spoke')).toBeTruthy();
    fireEvent.click(within(screen.getByText('no one spoke').closest('[data-call]')).getByRole('button', { name: 'Delete call' }));
    await waitFor(() => expect(state.sent.some((s) => s.path.endsWith('/calls/call-2'))).toBe(true));
    // the line's transcript count went from 2 to 1: the delete question says so
    window.confirm.mockClear();
    window.confirm.mockReturnValue(false);
    fireEvent.click(screen.getByRole('button', { name: 'Delete line' }));
    await waitFor(() => expect(window.confirm).toHaveBeenCalledWith('Delete Front desk and its 1 call transcript?'));
  });

  it('shows Refreshing… (disabled) while the calls load, then when they were updated', async () => {
    const { state } = mount({ props: { zone: 'Asia/Colombo' } });
    await editFirst();
    await screen.findByText('caller hung up');
    expect(screen.getByRole('button', { name: 'Refresh' }).disabled).toBe(false);
    const normal = apiFetch.getMockImplementation();
    let release;
    apiFetch.mockImplementation((...args) => (/\/calls$/.test(args[2])
      ? new Promise((resolve) => { release = () => resolve(json(200, state.calls)); })
      : normal(...args)));
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    expect((await screen.findByRole('button', { name: 'Refreshing…' })).disabled).toBe(true);
    await act(async () => { release(); });
    expect(screen.getByRole('button', { name: 'Refresh' }).disabled).toBe(false);
    expect(screen.getByText(/^Updated \d\d:\d\d:\d\d$/)).toBeTruthy();
  });

  it('puts each turn\'s timing beside its messages when the call has message ids', async () => {
    const stats = [
      { stopped_at: 6.2, heard_at: 7.46, first_audio_at: 9.04, error: null, user_message_id: 'u1', assistant_message_id: 'a1' },
      { stopped_at: 30.0, heard_at: 30.9, first_audio_at: null, error: 'hearing', user_message_id: null, assistant_message_id: null },
    ];
    mount({ extra: (path, opts) => (/^\/v1\/admin\/phone\/calls\/[^/]+$/.test(path) && (opts?.method ?? 'GET') === 'GET'
      ? json(200, { ...call(), lineId: 'line-1', stats, messages: [
        { id: 'u1', role: 'user', content: 'When do you open?', timestamp: 't', status: 'complete', finishReason: null },
        { id: 'a1', role: 'assistant', content: 'At nine.', timestamp: 't', status: 'complete', finishReason: 'stop' }] })
      : undefined) });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Transcript' }));
    const rows = (await screen.findAllByTestId('phone-row')).map((r) => r.textContent);
    expect(rows).toEqual(['Caller: When do you open?at 0:06', 'Line: At nine.first sound 2.8 s · heard after 1.3 s',
      'Not heard at 0:30']);
    expect(screen.queryByTestId('phone-turn-timings')).toBeNull();
  });

  it('lets the next click retry a transcript whose open failed', async () => {
    let failing = true;
    mount({ extra: (path, opts) => {
      if (!/^\/v1\/admin\/phone\/calls\/[^/]+$/.test(path) || (opts?.method ?? 'GET') !== 'GET') return undefined;
      if (failing) return refuse(500, 'boom', 'The database is down.');
      return json(200, { ...call(), lineId: 'line-1', stats: [], messages: [
        { id: 'm1', role: 'assistant', content: 'Hello.', timestamp: 't', status: 'complete', finishReason: 'stop' }] });
    } });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Transcript' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Transcript' }).disabled).toBe(false));
    expect(screen.queryByTestId('phone-transcript')).toBeNull();
    failing = false;
    fireEvent.click(screen.getByRole('button', { name: 'Transcript' }));       // the next click retries, not closes
    expect(await screen.findByTestId('phone-transcript')).toBeTruthy();
  });

  it('reloads the list when going back', async () => {
    const { state } = mount();
    await editFirst();
    state.lines[0] = { ...state.lines[0], callsToday: 9 };
    fireEvent.click(await screen.findByRole('button', { name: 'Back to the lines' }));
    expect(await screen.findByText(/9 calls today/)).toBeTruthy();
  });

  it.each([
    ['Longest call (minutes)', '0', /Longest call must/],
    ['Longest call (minutes)', '', /Longest call must/],
    ['Calls at once', '21', /Calls at once must/],
    ['Calls at once', '1.5', /Calls at once must/],
    ['Tokens a day', '-5', /Tokens a day must/],
  ])('disables Save with a hint when %s is %j', async (label, value, hint) => {
    mount();
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    expect(screen.getByRole('button', { name: 'Save line' }).disabled).toBe(true);
    expect(screen.getByText(hint)).toBeTruthy();
  });

  it('names the field of a Pydantic 422', async () => {
    mount({ extra: (path, opts) => (opts?.method === 'PATCH'
      ? json(422, { detail: [{ loc: ['body', 'maxCallS'], msg: 'Input should be greater than or equal to 60' }] }) : undefined) });
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Longest call');
    expect(alert.textContent).not.toContain('Request failed');
  });

  it('reads Closed, not On, for a line the gate turns away, and lets it be switched off', async () => {
    mount({ lines: [line({ project: null, projectAccess: null, closedReason: 'no_project' })] });
    const card = (await screen.findByText('Front desk')).closest('[data-line]');
    expect(within(card).getByText('Closed: no project')).toBeTruthy();
    expect(within(card).queryByText('On')).toBeNull();
    await editFirst();
    expect((await screen.findByLabelText('Line is on')).disabled).toBe(false);
  });

  it('uses the PBX-address sentence in the header when the listener is on without an address', async () => {
    mount({ status: { listening: true, pbx_address: null, allow: [], active: 0 } });
    expect(await screen.findByText('Set PHONE_PBX_ADDRESS to the address your phone system dials, then restart.')).toBeTruthy();
  });

  it('plays nothing and leaks nothing when the editor closed before the clip arrived', async () => {
    const played = vi.fn();
    vi.stubGlobal('Audio', class { play() { played(); return Promise.resolve(); } });
    URL.createObjectURL = vi.fn(() => 'blob:late');
    URL.revokeObjectURL = vi.fn();
    let release;
    const gate = new Promise((r) => { release = r; });
    mount({ extra: (path) => (/\/clips\/greeting$/.test(path)
      ? gate.then(() => ({ ok: true, status: 200, blob: async () => new Blob(['x']) })) : undefined) });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Hear the welcome' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to the lines' }));
    await screen.findByRole('button', { name: 'New line' });
    release();
    await new Promise((r) => setTimeout(r, 20));
    expect(played).not.toHaveBeenCalled();
    expect(URL.createObjectURL).not.toHaveBeenCalled();
  });

  it('shows "in progress" once for a running call, and asks plainly about a call with no transcript', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    mount({ calls: [call({ endedAt: null, lengthS: null, endReason: null, transcript: false })] });
    await editFirst();
    const row = (await screen.findByText('in progress')).closest('[data-call]');
    expect(within(row).getAllByText('in progress')).toHaveLength(1);
    fireEvent.click(within(row).getByRole('button', { name: 'Delete call' }));
    expect(confirm).toHaveBeenCalledWith('Delete this call?');
  });

  // ---- fix round 2 (R12.9) ----

  it('restores the saved voice and accent when the saved engine is picked back, and the form is clean', async () => {
    const gone = line({ voice: { engine: 'chirp', voice: 'Zephyr', accent: 'en-GB' } });
    const { state, props } = mount({ lines: [gone], extra: (path) => (path === '/v1/admin/phone/voices'
      ? json(200, { engines: [VOICES.engines[0]] }) : undefined) });
    await editFirst();
    await screen.findByLabelText('Voice engine');
    choose('Voice engine', 'kokoro');
    choose('Voice engine', 'chirp');
    expect(screen.getByLabelText('Voice').value).toBe('Zephyr');
    expect(screen.getByLabelText('English accent').value).toBe('en-GB');
    await waitFor(() => expect(props.onDirtyChange).toHaveBeenLastCalledWith(false));
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ name: 'Reception' });
  });

  it('names an engine the server dropped by its display name', async () => {
    mount({ lines: [line({ voice: { engine: 'chirp', voice: 'Zephyr', accent: null } })],
      extra: (path) => {
        if (path === '/v1/admin/phone/voices') return json(200, { engines: [VOICES.engines[0]] });
        if (path === '/v1/admin/chat-voice') return json(200, { engines: [{ id: 'chirp', label: 'Chirp 3 HD', available: false }] });
        return undefined;
      } });
    await editFirst();
    await waitFor(() => expect(within(screen.getByLabelText('Voice engine')).getByRole('option', { name: 'Chirp 3 HD (not set up here)' })).toBeTruthy());
  });

  it('shows Opening and holds Edit and New line while a line is read; the editor then opens on that line', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    mount({ extra: (path, opts) => (/lines\/line-1$/.test(path) && (opts?.method ?? 'GET') === 'GET'
      ? gate.then(() => json(200, line({ name: 'Front desk' }))) : undefined) });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Front desk' }));
    expect(await screen.findByText('Opening…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'New line' }).disabled).toBe(true);
    expect(screen.getByRole('button', { name: 'Edit Front desk' }).disabled).toBe(true);
    release();
    expect((await screen.findByLabelText('Name')).value).toBe('Front desk');
    expect(screen.queryByText('Opening…')).toBeNull();
  });

  it('shows a failed Edit read in the list, with the API\'s words', async () => {
    mount({ extra: (path, opts) => (/lines\/line-1$/.test(path) && (opts?.method ?? 'GET') === 'GET'
      ? refuse(404, 'not_found', "This phone line doesn't exist.") : undefined) });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Front desk' }));
    expect((await screen.findByRole('alert')).textContent).toContain("This phone line doesn't exist.");
    expect(screen.queryByLabelText('Name')).toBeNull();
  });

  it('never quotes seconds in a longest-call 422', async () => {
    mount({ extra: (path, opts) => (opts?.method === 'PATCH'
      ? json(422, { detail: [{ loc: ['body', 'maxCallS'], msg: 'Input should be less than or equal to 3600' }] }) : undefined) });
    await editFirst();
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    const text = (await screen.findByRole('alert')).textContent;
    expect(text).toContain('Longest call');
    expect(text).toContain('minutes');
    expect(text).not.toContain('3600');
  });

  it('shows 90 seconds as 1.5 minutes and saves it untouched', async () => {
    const { state } = mount({ lines: [line({ maxCallS: 90 })] });
    await editFirst();
    expect((await screen.findByLabelText('Longest call (minutes)')).value).toBe('1.5');
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ name: 'Reception' });
    fireEvent.change(screen.getByLabelText('Longest call (minutes)'), { target: { value: '2.5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(2));
    expect(state.sent[1].body).toEqual({ maxCallS: 150 });
  });

  it('reads Closed when the line is on but has lost access to its project', async () => {
    mount({ lines: [line({ projectAccess: false, closedReason: 'no_access' })] });
    const card = (await screen.findByText('Front desk')).closest('[data-line]');
    expect(within(card).getByText('Closed: no access')).toBeTruthy();
  });

  it.each([
    [{ enabled: false, closedReason: 'off' }, 'Off'],
    [{ closedReason: 'no_project', project: null, projectAccess: null }, 'Closed: no project'],
    [{ closedReason: 'no_access', projectAccess: false }, 'Closed: no access'],
    [{ closedReason: 'budget' }, 'Closed: token budget used up'],
    [{ closedReason: 'model' }, 'Closed: model withdrawn'],
    [{ closedReason: 'clips', access: 'verified' }, 'Closed: sign-in prompts not recorded'],
    [{ closedReason: null }, 'On'],
  ])('the card says why a line turns callers away: %j reads %s', async (over, words) => {
    mount({ lines: [line(over)] });
    const card = (await screen.findByText('Front desk')).closest('[data-line]');
    expect(within(card).getByText(words)).toBeTruthy();
  });

  it('reads "On · the listener is off" for a line that answers while the listener is off', async () => {
    mount({ lines: [line({ snippet: null }), line({ id: 'line-2', name: 'Spa', enabled: false, closedReason: 'off' }),
      line({ id: 'line-3', name: 'Bar', closedReason: 'budget' })],
    status: { listening: false, pbx_address: null, allow: [], active: 0 } });
    const card = (name) => screen.getByText(name).closest('[data-line]');
    await screen.findByText('Front desk');
    expect(within(card('Front desk')).getByText('On · the listener is off')).toBeTruthy();
    expect(within(card('Spa')).getByText('Off')).toBeTruthy();
    expect(within(card('Bar')).getByText('Closed: token budget used up')).toBeTruthy();
  });

  it('unticking Line is on and saving sends only enabled false', async () => {
    const { state } = mount();
    await editFirst();
    fireEvent.click(await screen.findByLabelText('Line is on'));
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ enabled: false });
  });

  // ---- final fix wave ----

  it('says what empty and 0 mean beside Tokens a day, and its hint never calls 0 a cap', async () => {
    mount();
    await editFirst();
    expect(await screen.findByText("Empty: the server's default. 0: no limit.")).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Tokens a day'), { target: { value: '-5' } });
    const hint = screen.getByText(/Tokens a day must/).textContent;
    expect(hint).toContain('0 for no limit');
    expect(hint).not.toMatch(/0 or more/);
  });

  it('shows each turn\'s first sound and when it was heard under the transcript, and errors in words', async () => {
    const stats = [
      { stopped_at: 6.2, heard_at: 7.46, first_text_at: 8.0, first_sentence_at: 8.3, first_audio_at: 9.04, error: null },
      { stopped_at: 20.0, heard_at: 21.06, first_text_at: null, first_sentence_at: null, first_audio_at: 22.5, error: 'voice' },
      { stopped_at: 30.0, heard_at: 31.0, first_text_at: null, first_sentence_at: null, first_audio_at: null, error: 'hearing' },
      { stopped_at: 40.0, heard_at: 41.0, first_text_at: null, first_sentence_at: null, first_audio_at: 43.0, error: 'empty' },
      { stopped_at: 50.0, heard_at: 51.0, first_text_at: null, first_sentence_at: null, first_audio_at: null, error: 'begin' },
    ];
    mount({ extra: (path, opts) => (/^\/v1\/admin\/phone\/calls\/[^/]+$/.test(path) && (opts?.method ?? 'GET') === 'GET'
      ? json(200, { ...call(), lineId: 'line-1', stats, messages: [
        { id: 'm1', role: 'assistant', content: 'Hello.', timestamp: 't', status: 'complete', finishReason: 'stop' }] })
      : undefined) });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Transcript' }));
    const timings = await screen.findByTestId('phone-turn-timings');
    expect(within(timings).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Turn 1: first sound 2.8 s · heard after 1.3 s',
      'Turn 2: first sound 2.5 s · heard after 1.1 s · a sentence was skipped',
      'Not heard',
      'Turn 3: first sound 3.0 s · heard after 1.0 s · said nothing',
      'Turn 4: heard after 1.0 s · the answer failed',
    ]);
    const text = screen.getByTestId('phone-transcript').textContent;
    expect(text.indexOf('Hello.')).toBeLessThan(text.indexOf('Turn 1'));
  });

  it('numbers only the turns: a misheard clip between two reads "Not heard", with the sorry\'s first sound if any', async () => {
    // A call with 2 turns (its list says so) never shows "Turn 3". The misheard clip after the turns got the
    // "Sorry, I didn't get that" clip, whose first sound the entry carries.
    const stats = [
      { stopped_at: 6.2, heard_at: 7.46, first_text_at: 8.0, first_sentence_at: 8.3, first_audio_at: 9.04, error: null },
      { stopped_at: 12.0, heard_at: 12.9, first_text_at: null, first_sentence_at: null, first_audio_at: null, error: 'hearing' },
      { stopped_at: 20.0, heard_at: 21.0, first_text_at: 21.5, first_sentence_at: 21.6, first_audio_at: 22.0, error: null, babble: true },
      { stopped_at: 30.0, heard_at: 30.8, first_text_at: null, first_sentence_at: null, first_audio_at: 30.9, error: 'hearing' },
    ];
    mount({ extra: (path, opts) => (/^\/v1\/admin\/phone\/calls\/[^/]+$/.test(path) && (opts?.method ?? 'GET') === 'GET'
      ? json(200, { ...call(), turns: 2, lineId: 'line-1', stats, messages: [
        { id: 'm1', role: 'assistant', content: 'Hello.', timestamp: 't', status: 'complete', finishReason: 'stop' }] })
      : undefined) });
    await editFirst();
    fireEvent.click(await screen.findByRole('button', { name: 'Transcript' }));
    const timings = await screen.findByTestId('phone-turn-timings');
    expect(within(timings).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Turn 1: first sound 2.8 s · heard after 1.3 s',
      'Not heard',
      'Turn 2: first sound 2.0 s · heard after 1.0 s',
      'Not heard: first sound 0.9 s',
    ]);
  });

  it('says a switched-off profile answers as the default, in the list and the attachment line', async () => {
    mount({ lines: [line({ profile: { id: 'pr-3', name: 'Night desk', enabled: false } })] });
    const card = (await screen.findByText('Front desk')).closest('[data-line]');
    expect(within(card).getByText('Night desk (switched off: answers as the default profile) · Product docs')).toBeTruthy();
    await editFirst();
    expect(await screen.findByText(/answers as Night desk \(switched off: answers as the default profile\)/)).toBeTruthy();
  });

  it('clears Opening and frees New line and Edit after an Edit read fails on the network', async () => {
    mount({ extra: (path, opts) => (/lines\/line-1$/.test(path) && (opts?.method ?? 'GET') === 'GET'
      ? Promise.reject(new TypeError('Failed to fetch')) : undefined) });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Front desk' }));
    await screen.findByRole('alert');
    expect(screen.queryByText('Opening…')).toBeNull();
    expect(screen.getByRole('button', { name: 'New line' }).disabled).toBe(false);
    expect(screen.getByRole('button', { name: 'Edit Front desk' }).disabled).toBe(false);
  });

  it('shows 100 seconds as 1.67 minutes, a valid value for the field, and saves it untouched', async () => {
    const { state } = mount({ lines: [line({ maxCallS: 100 })] });
    await editFirst();
    const field = await screen.findByLabelText('Longest call (minutes)');
    expect(field.value).toBe('1.67');
    expect(field.getAttribute('step')).toBe('any');      // 1.5 or 1.67 is not a step mismatch
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ name: 'Reception' });
  });

  it('shows the card\'s last call and the calls list in the deployment\'s zone', async () => {
    mount({ props: { zone: 'Asia/Colombo' } });       // UTC+05:30: 14:02 UTC is 19:32 there
    const card = (await screen.findByText('Front desk')).closest('[data-line]');
    expect(within(card).getByText(/last 2026-11-21 19:32/)).toBeTruthy();
    await editFirst();
    const row = (await screen.findByText('caller hung up')).closest('[data-call]');
    expect(within(row).getByText('2026-11-21 19:32')).toBeTruthy();
  });

  it('reads the calls again after a save', async () => {
    const { state } = mount();
    await editFirst();
    await screen.findByText('caller hung up');
    state.calls = [call(), call({ id: 'call-2', endReason: 'idle' })];
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Reception' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    expect(await screen.findByText('no one spoke')).toBeTruthy();
  });
});
