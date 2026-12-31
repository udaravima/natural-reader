import { describe, it, expect, vi, beforeEach } from 'vitest';
import { useState } from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import ChatView from './ChatView';
import { useTalk } from '../hooks/useTalk';
import { listen } from '../lib/speech/listen';
import { apiFetch } from '../utils/apiFetch';

vi.mock('../lib/speech/listen', () => ({ listen: vi.fn() }));
vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn(async () => ({ ok: false, status: 404, json: async () => ({}) })) }));

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', borderSecondary: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const WINDOW = { vad_start: 0.5, vad_stay: 0.35, min_speech_ms: 250, pre_roll_ms: 300, silence_ms: 700, language: 'en', max_no_speech: 0.4, min_logprob: -1 };
const TALK = {
  status: { enabled: true, ready: true, window: WINDOW }, synthesizeText: vi.fn(async () => null), voice: 'af_heart',
  speed: 1, volume: 1, requestTimeout: 15, onListening: vi.fn(), sessionId: 's-1',
};
const mic = () => ({ destroy: vi.fn(), pause: vi.fn(async () => {}), start: vi.fn(async () => {}) });

// `talk`: what App gives useTalk, or null for someone who may not talk.
function Harness({ talk: given, ...over }) {
  const [draft, setDraft] = useState('');
  const talk = useTalk({
    allowed: Boolean(given), apiHost: '', apiPort: '', sendMessage: vi.fn(), stopStream: vi.fn(), showToast: vi.fn(), ...given,
  });
  return (
    <ChatView theme={theme} darkMode={false} effectiveIsMobile={false} messages={[]} isStreaming={false}
      selectedModel="ollama:m" reachable sendMessage={vi.fn()} stopStream={vi.fn()} speakingMessageId={null}
      speakMessage={vi.fn()} stopSpeaking={vi.fn()} downloadingMessageId={null} downloadMessageAudio={vi.fn()}
      showToast={vi.fn()} pins={[]} onRemovePin={vi.fn()} numCtx={null} draft={draft} setDraft={setDraft}
      apiHost="" apiPort="" talk={talk} {...over} />
  );
}
const talkButton = () => screen.queryByRole('button', { name: 'Talk' });
async function startTalking(over = {}) {
  const opened = mic();
  listen.mockResolvedValue(opened);
  const view = render(<Harness talk={TALK} {...over} />);
  await act(async () => { fireEvent.click(talkButton()); });
  return { ...view, opened };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('ChatView: Talk', () => {
  it('someone who may talk finds Talk beside the typing box', () => {
    render(<Harness talk={TALK} />);
    expect(talkButton()).toBeEnabled();
  });

  it('someone who may not finds no Talk at all', () => {
    render(<Harness talk={null} />);
    expect(talkButton()).not.toBeInTheDocument();
  });

  it('Talk swaps the typing box for the conversation, at once', async () => {
    await startTalking();
    expect(screen.getByRole('status')).toHaveTextContent('Listening');
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(TALK.onListening).toHaveBeenCalled();
  });

  it('End brings the typing box back, with the focus in it', async () => {
    const { opened } = await startTalking();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'End' })); });
    expect(opened.destroy).toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveFocus();
  });

  // Settings, Talk: what the person changed on this device, over the server's defaults.
  it('listens with the person\'s own Talk settings over the server\'s', async () => {
    await startTalking({ talk: { ...TALK, choices: { gate: true, gate_db: 6, auto_gain: false, silence_ms: 1200 } } });
    expect(listen.mock.calls[0][0].settings).toMatchObject({
      ...WINDOW, gate: true, gate_db: 6, auto_gain: false, silence_ms: 1200, noise_suppression: true,
    });
    expect(screen.getByText('Ignoring voices 6 dB quieter than yours')).toBeInTheDocument();
  });

  it('with no choices, exactly what the server says, the gate off', async () => {
    await startTalking();
    expect(listen.mock.calls[0][0].settings).toMatchObject({ ...WINDOW, gate: false, auto_gain: true });
  });

  it('the Talk settings are a tap away while talking', async () => {
    const onOpenSettings = vi.fn();
    await startTalking({ talk: { ...TALK, onOpenSettings } });
    fireEvent.click(screen.getByRole('button', { name: 'Talk settings' }));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });

  // The Speaking switch sits where the person is talking, not only in Settings (spec 2026-11-04-speech-choices).
  const SPEAKING_STATUS = {
    enabled: true, ready: true, engine: 'local', heard_by: 'this server', window: WINDOW,
    languages: [{ code: 'en', name: 'English' }, { code: 'si', name: 'Sinhala' }],
    hears: [{ code: 'si', name: 'Sinhala', model: 'whisper-small-si', label: 'Whisper small, Sinhala (run12)' }],
    default_model: { id: 'small', label: 'Whisper small' },
  };

  it('the Talk panel has the Speaking switch, and a tap sets the Speech language', async () => {
    const setSpeechLanguage = vi.fn();
    await startTalking({ talk: { ...TALK, status: SPEAKING_STATUS }, speechLanguage: 'auto', setSpeechLanguage });
    fireEvent.click(screen.getByRole('button', { name: 'Speaking: Auto (English)' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /Sinhala/ }));
    expect(setSpeechLanguage).toHaveBeenCalledWith('si');
  });

  it('the message box has the Speaking switch beside the microphone', async () => {
    const { apiFetch } = await import('../utils/apiFetch');
    apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/speech/status'
      ? { ok: true, status: 200, json: async () => SPEAKING_STATUS }
      : { ok: false, status: 404, json: async () => ({}) }));
    const setSpeechLanguage = vi.fn();
    render(<Harness talk={TALK} speechLanguage="si" setSpeechLanguage={setSpeechLanguage} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Speaking: Sinhala' }));
    fireEvent.click(screen.getByRole('menuitemradio', { name: /English/ }));
    expect(setSpeechLanguage).toHaveBeenCalledWith('en');
  });

  // On a phone the message box's row has no room: the switch sits in the row of chips just above it.
  it('on a phone the Speaking switch sits above the message box, not squeezing it', async () => {
    const { apiFetch } = await import('../utils/apiFetch');
    apiFetch.mockImplementation(async (h, p, path) => (path === '/v1/speech/status'
      ? { ok: true, status: 200, json: async () => SPEAKING_STATUS }
      : { ok: false, status: 404, json: async () => ({}) }));
    render(<Harness talk={TALK} effectiveIsMobile speechLanguage="auto" setSpeechLanguage={vi.fn()} />);
    const chip = await screen.findByRole('button', { name: 'Speaking: Auto' });
    expect(chip.closest('[data-testid="composer-chips"]')).not.toBeNull();
    expect(screen.getAllByRole('button', { name: /^Speaking: / })).toHaveLength(1);
  });

  it('lies on the chat itself, with no box round it and nothing that clips the drawing', async () => {
    const boxed = { ...theme, border: 'a-border', bgSecondary: 'a-sheet' };
    await startTalking({ theme: boxed });
    const box = document.querySelector('.chat-box');
    expect(box).not.toHaveClass('a-border');
    expect(box).not.toHaveClass('a-sheet');
    expect(box.parentElement).toHaveClass('chat-talk');
    expect(box.parentElement).not.toHaveClass('overflow-y-auto');
    fireEvent.click(screen.getByRole('button', { name: 'End' }));
    expect(document.querySelector('.chat-box')).toHaveClass('a-border', 'a-sheet');
  });

  it('draws the look picked for the read-aloud', async () => {
    await startTalking({ readAloudLook: { button: 'line', movement: 1 } });
    expect(document.querySelector('.talk-stage').style.width).toBe('213.6px');   // the line's 178, at Talk's size
  });

  it('opening another chat ends the conversation there', async () => {
    const { opened, rerender } = await startTalking();
    await act(async () => { rerender(<Harness talk={{ ...TALK, sessionId: 's-2' }} />); });
    expect(opened.destroy).toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('a new chat getting its id from the first thing said is the same chat', async () => {
    const fresh = { ...TALK, sessionId: null, sendMessage: vi.fn(() => new Promise(() => {})) };
    const { opened, rerender } = await startTalking({ talk: fresh });
    apiFetch.mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ text: 'Hello there', no_speech: 0.02, avg_logprob: -0.2 }) });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    expect(fresh.sendMessage).toHaveBeenCalled();
    await act(async () => { rerender(<Harness talk={{ ...fresh, sessionId: 's-9' }} />); });
    expect(opened.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent('Preparing reply');
  });

  it('losing the right to talk ends it', async () => {
    const { opened, rerender } = await startTalking();
    await act(async () => { rerender(<Harness talk={null} />); });
    expect(opened.destroy).toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toBeInTheDocument();
  });

  it('waits while a typed reply is still being written', () => {
    render(<Harness talk={TALK} isStreaming />);
    expect(talkButton()).toBeDisabled();
  });
});
