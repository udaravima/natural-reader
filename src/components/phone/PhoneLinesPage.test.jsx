import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import PhoneLinesPage from './PhoneLinesPage';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

const L1 = '11111111-1111-4111-8111-111111111111';
const L2 = '22222222-2222-4222-8222-222222222222';
const ANA = '3f1c2b9e-5d84-4c6a-9a51-0e7a6b1d2c11';
const C1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const C2 = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

const can = (over = {}) => ({ manage: true, attach: false, changeAttachment: false, detach: true, ...over });
const line = (over = {}) => ({
  id: L1, name: 'Front desk', enabled: false, profile: { id: 'p', name: 'The Librarian', enabled: true },
  project: { id: 'pp', name: 'Product docs' }, model: 'ollama:llama3', voice: { engine: 'kokoro', voice: 'af_heart', accent: null },
  language: 'en', greeting: 'Hello there.', maxCallS: 600, maxCalls: 2, dailyTokens: null, callsToday: 0, lastCallAt: null,
  transcripts: 1, extension: '810', access: 'verified', projectAccess: true, attachedBy: null, attachedAt: null,
  managers: [], closedReason: null, can: can(), ...over,
});
const call = (over = {}) => ({
  id: C1, startedAt: '2026-11-21T14:02:00Z', endedAt: '2026-11-21T14:04:31Z', lengthS: 151, endReason: 'caller',
  turns: 4, slowestFirstSoundS: 2.9, transcript: true, caller: null, inProgress: false, ...over,
});

function mount({ lines = [line()], calls = [call()], voices, extra } = {}) {
  const state = { sent: [], lines: lines.map((l) => ({ ...l })) };
  apiFetch.mockImplementation(async (h, p, path, opts = {}) => {
    const method = opts.method ?? 'GET';
    const answered = extra?.(path, opts, state);
    if (answered) return answered;
    if (path === '/v1/chat/profiles') return json(200, { profiles: [{ id: 'p2', name: 'Reception' }] });
    if (path === '/v1/phone/lines') return json(200, state.lines);
    if (/^\/v1\/phone\/lines\/[^/]+\/voices$/.test(path)) {
      return json(200, voices ?? { engine: 'kokoro', label: 'Kokoro', voices: ['af_heart', 'bm_george'] });
    }
    if (/^\/v1\/phone\/lines\/[^/]+$/.test(path) && method === 'PATCH') {
      const body = JSON.parse(opts.body);
      state.sent.push({ method, path, body });
      const id = path.split('/').pop();
      const at = state.lines.findIndex((l) => l.id === id);
      state.lines[at] = { ...state.lines[at], ...body, ...(body.voice && { voice: { ...state.lines[at].voice, ...body.voice } }) };
      return json(200, state.lines[at]);
    }
    if (/\/clips\/greeting$/.test(path)) return { ok: true, status: 200, blob: async () => new Blob(['RIFF'], { type: 'audio/wav' }) };
    if (/^\/v1\/phone\/lines\/[^/]+\/calls/.test(path)) return json(200, calls);
    if (path === `/v1/phone/calls/${C1}`) {
      return json(200, { ...call(), stats: [], messages: [
        { id: 'm1', role: 'assistant', content: 'Hello, you called the front desk.', timestamp: 't', status: 'complete', finishReason: 'stop' },
        { id: 'm2', role: 'user', content: 'What are your opening hours?', timestamp: 't', status: 'complete', finishReason: null },
      ] });
    }
    return json(404, {});
  });
  const props = { theme, apiHost: '', apiPort: '', showToast: vi.fn(), onBack: vi.fn() };
  render(<PhoneLinesPage {...props} />);
  return { state, props };
}

const realCreate = URL.createObjectURL;
const realRevoke = URL.revokeObjectURL;

describe('PhoneLinesPage', () => {
  beforeEach(() => { vi.clearAllMocks(); });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    URL.createObjectURL = realCreate;
    URL.revokeObjectURL = realRevoke;
  });

  it('lets a manager enable general chat on a line without a project', async () => {
    const { state } = mount({ lines: [line({ project: null, routing: 'fixed' })] });
    fireEvent.change(await screen.findByLabelText('Line mode'), { target: { value: 'general' } });
    await screen.findByText('Reception');
    fireEvent.change(screen.getByLabelText('Answers as'), { target: { value: 'p2' } });
    fireEvent.click(screen.getByLabelText('Line is on'));
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent.at(-1)?.body).toEqual({ routing: 'general', enabled: true, lineProfile: 'p2' }));
  });

  it('lists only the lines I manage', async () => {
    mount({ lines: [line(), line({ id: L2, name: 'Back desk', can: can({ manage: false, changeAttachment: true }) })] });
    expect(await screen.findByText('Front desk')).toBeTruthy();
    expect(screen.queryByText('Back desk')).toBeNull();
  });

  it('says so when I manage no line, and goes back', async () => {
    const { props } = mount({ lines: [line({ can: can({ manage: false }) })] });
    expect(await screen.findByText('You manage no phone line.')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(props.onBack).toHaveBeenCalledTimes(1);
  });

  it("edits the welcome and limits; the engine stays the admin's", async () => {
    const { state } = mount();
    const welcome = await screen.findByLabelText('Welcome message');
    // the engine is named, never a control
    expect(await screen.findByText('Kokoro')).toBeTruthy();
    expect(screen.queryByLabelText('Voice engine')).toBeNull();
    expect(screen.queryByLabelText('Model')).toBeNull();
    expect(screen.queryByLabelText('Name')).toBeNull();
    fireEvent.change(welcome, { target: { value: 'Welcome to the desk.' } });
    fireEvent.change(screen.getByLabelText('Longest call (minutes)'), { target: { value: '5' } });
    fireEvent.change(screen.getByLabelText('Calls at once'), { target: { value: '3' } });
    await waitFor(() => expect(within(screen.getByLabelText('Voice')).getByRole('option', { name: 'bm_george' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'bm_george' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].path).toBe(`/v1/phone/lines/${L1}`);
    expect(state.sent[0].body).toEqual({ greeting: 'Welcome to the desk.', maxCallS: 300, maxCalls: 3, voice: { voice: 'bm_george' } });
  });

  it("sends a Google voice's accent with it, and never an engine", async () => {
    const { state } = mount({
      lines: [line({ voice: { engine: 'chirp', voice: 'Aoede', accent: 'en-US' } })],
      voices: { engine: 'chirp', label: 'Chirp 3 HD', voices: ['Aoede', 'Charon'], accents: [{ code: 'en-US', label: 'American' }, { code: 'en-GB', label: 'British' }] },
    });
    expect(await screen.findByText('Chirp 3 HD')).toBeTruthy();
    await waitFor(() => expect(within(screen.getByLabelText('English accent')).getByRole('option', { name: 'British' })).toBeTruthy());
    fireEvent.change(screen.getByLabelText('English accent'), { target: { value: 'en-GB' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ voice: { voice: 'Aoede', accent: 'en-GB' } });
  });

  it('shows the project, access and profile it answers with, read-only', async () => {
    mount();
    expect(await screen.findByText('Product docs · Verified users only · answers as The Librarian')).toBeTruthy();
  });

  it('switches the line on and plays the welcome', async () => {
    const { state } = mount();
    URL.createObjectURL = vi.fn(() => 'blob:greeting');
    URL.revokeObjectURL = vi.fn();
    let src = null;
    vi.stubGlobal('Audio', class { constructor(url) { src = url; } play() { return Promise.resolve(); } });
    fireEvent.click(await screen.findByLabelText('Line is on'));
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ enabled: true });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Hear the welcome' }).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Hear the welcome' }));
    await waitFor(() => expect(src).toBe('blob:greeting'));
    expect(apiFetch).toHaveBeenCalledWith('', '', `/v1/phone/lines/${L1}/clips/greeting`);
    expect(URL.createObjectURL.mock.calls[0][0]).toBeInstanceOf(Blob);
  });

  it('cannot switch on a line with no project, and says why', async () => {
    mount({ lines: [line({ project: null, profile: null, projectAccess: null, can: can({ attach: true, detach: false }) })] });
    const on = await screen.findByLabelText('Line is on');
    expect(on.disabled).toBe(true);
    expect(screen.getByText("No project yet. A manager who maintains a project puts it on this line from the project's page.")).toBeTruthy();
  });

  it("opens an anonymous call's transcript; a verified one has none", async () => {
    mount({ calls: [call(), call({ id: C2, transcript: false, caller: { id: ANA, name: 'Ana Perera' } })] });
    const anonymous = (await screen.findAllByText('caller hung up'))[0].closest('[data-call]');
    fireEvent.click(within(anonymous).getByRole('button', { name: 'Transcript' }));
    expect(await screen.findByText('What are your opening hours?')).toBeTruthy();
    const verified = screen.getByText('Ana Perera · verified').closest('[data-call]');
    expect(within(verified).queryByRole('button', { name: 'Transcript' })).toBeNull();
    expect(within(verified).getByText('Only Ana Perera can read this call, in their own chat history.')).toBeTruthy();
  });

  it('shows a refused save in the API words', async () => {
    mount({ extra: (path, opts) => (opts?.method === 'PATCH'
      ? json(403, { detail: { error: 'not_manager', reason: 'not_manager', message: "Only this line's managers can do that." } }) : undefined) });
    fireEvent.click(await screen.findByLabelText('Line is on'));
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    expect((await screen.findByRole('alert')).textContent).toContain("Only this line's managers can do that.");
  });
});
