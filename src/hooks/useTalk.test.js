import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTalk } from './useTalk';
import { listen } from '../lib/speech/listen';
import { apiFetch } from '../utils/apiFetch';

vi.mock('../lib/speech/listen', () => ({ listen: vi.fn() }));
vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));

const STATUS = { enabled: true, ready: true, window: { silence_ms: 700, language: 'en', max_no_speech: 0.4, min_logprob: -1 } };
const mic = () => ({ destroy: vi.fn(), pause: vi.fn(async () => {}), start: vi.fn(async () => {}) });
const props = (over = {}) => ({
  allowed: true, status: STATUS, sessionId: 's-1', apiHost: '', apiPort: '', sendMessage: vi.fn(), stopStream: vi.fn(),
  synthesizeText: vi.fn(), showToast: vi.fn(), voice: 'v', speed: 1, volume: 1, requestTimeout: 15, ...over,
});
/** Talk under way, with the microphone it opened. */
async function talking(over = {}) {
  const opened = mic();
  listen.mockResolvedValue(opened);
  const first = props(over);
  const hook = renderHook((given) => useTalk(given), { initialProps: first });
  await act(async () => { await hook.result.current.speech.start(); });
  const change = (next) => act(async () => { hook.rerender({ ...first, ...next }); });
  return { ...hook, opened, first, change, speech: () => hook.result.current.speech };
}

beforeEach(() => { vi.clearAllMocks(); });

describe('useTalk', () => {
  it('is nothing for someone who may not talk', () => {
    expect(renderHook(() => useTalk(props({ allowed: false }))).result.current).toBeNull();
  });

  // No screen closes the microphone by going away: signing out, or losing the right to talk, has to do it here.
  it('signing out closes the microphone', async () => {
    const { opened, change, result } = await talking();
    await change({ allowed: false });
    expect(opened.destroy).toHaveBeenCalled();
    expect(result.current).toBeNull();
    await change({ allowed: true });
    expect(result.current.speech.phase).toBe('off');
  });

  it('a microphone still opening when the person signs out is closed as it arrives', async () => {
    let arrive;
    listen.mockReturnValue(new Promise((resolve) => { arrive = resolve; }));
    const opened = mic(), first = props();
    const { result, rerender } = renderHook((given) => useTalk(given), { initialProps: first });
    act(() => { result.current.speech.start(); });
    rerender({ ...first, allowed: false });
    await act(async () => { arrive(opened); });
    expect(opened.destroy).toHaveBeenCalled();
  });

  it('goes quiet when something else is read aloud, and says how to go on', async () => {
    const { opened, change, speech, first } = await talking();
    await change({ otherVoice: true });
    expect(opened.pause).toHaveBeenCalled();
    expect(opened.destroy).not.toHaveBeenCalled();
    expect(speech().muted).toBe(true);
    expect(first.showToast).toHaveBeenCalledWith(expect.stringContaining('Press Unmute'), 5000);
    await change({ otherVoice: false });
    expect(speech().muted).toBe(true);                    // the microphone never opens by itself
  });

  it('says nothing about it when the person had muted Talk already', async () => {
    const { change, speech, first } = await talking();
    await act(async () => { await speech().toggleMute(); });
    await change({ otherVoice: true });
    expect(first.showToast).not.toHaveBeenCalled();
  });

  it('started over a narration, it stops the narration and not itself', async () => {
    const onListening = vi.fn();
    const { opened, speech } = await talking({ otherVoice: true, onListening });
    expect(onListening).toHaveBeenCalled();
    expect(opened.pause).not.toHaveBeenCalled();
    expect(speech().phase).toBe('listening');
  });

  it('goes quiet for it even while still starting, and leaves it reading', async () => {
    let arrive;
    const opened = { ...mic(), start: vi.fn(() => new Promise((done) => { arrive = done; })) };
    listen.mockResolvedValue(opened);
    const first = props({ onListening: vi.fn() });
    const { result, rerender } = renderHook((given) => useTalk(given), { initialProps: first });
    await act(async () => { result.current.speech.start(); });
    expect(result.current.speech.phase).toBe('starting');
    await act(async () => { rerender({ ...first, otherVoice: true }); });
    expect(first.showToast).toHaveBeenCalledWith(expect.stringContaining('Press Unmute'), 5000);
    await act(async () => { arrive(); });
    expect(result.current.speech.muted).toBe(true);
    expect(first.onListening).not.toHaveBeenCalled();
  });

  // The conversation belongs to the chat it began in. A new chat has no id until its first message, so the id that
  // message gets is no other chat, and any other id is.
  describe('in a new chat', () => {
    const apiAnswer = { ok: true, status: 200, json: async () => ({ text: 'Hello there', no_speech: 0.02, avg_logprob: -0.2 }) };
    const say = () => act(async () => { listen.mock.calls.at(-1)[0].onSpeechEnded(new Float32Array(1600)); });

    it('ends when another chat is opened before anything was said', async () => {
      const { opened, change, speech } = await talking({ sessionId: null });
      await change({ sessionId: 's-old' });
      expect(opened.destroy).toHaveBeenCalled();
      expect(speech().phase).toBe('off');
    });

    it('goes on in the chat its first message makes, and ends with that one', async () => {
      apiFetch.mockResolvedValue(apiAnswer);
      const { opened, change, speech, first } = await talking({ sessionId: null, sendMessage: vi.fn(() => new Promise(() => {})) });
      await say();
      expect(first.sendMessage).toHaveBeenCalled();
      await change({ sessionId: 's-new' });
      expect(opened.destroy).not.toHaveBeenCalled();
      expect(speech().phase).toBe('thinking');
      await change({ sessionId: 's-old' });
      expect(opened.destroy).toHaveBeenCalled();
    });

    it('a first message that was refused made no chat: the next one opened is another', async () => {
      apiFetch.mockResolvedValue(apiAnswer);
      const { opened, change, first } = await talking({ sessionId: null, sendMessage: vi.fn(async () => ({ sent: false, refused: true })) });
      await say();
      expect(first.sendMessage).toHaveBeenCalled();
      await change({ sessionId: 's-old' });
      expect(opened.destroy).toHaveBeenCalled();
    });
  });

  it('something read aloud while Talk is off changes nothing', async () => {
    const first = props();
    const { rerender } = renderHook((given) => useTalk(given), { initialProps: first });
    rerender({ ...first, otherVoice: true });
    expect(first.showToast).not.toHaveBeenCalled();
  });
});
