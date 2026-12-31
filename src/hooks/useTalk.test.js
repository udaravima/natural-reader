import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useTalk } from './useTalk';
import { listen } from '../lib/speech/listen';

vi.mock('../lib/speech/listen', () => ({ listen: vi.fn() }));
vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));

const STATUS = { enabled: true, ready: true, window: { silence_ms: 700, language: 'en' } };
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

  it('something read aloud while Talk is off changes nothing', async () => {
    const first = props();
    const { rerender } = renderHook((given) => useTalk(given), { initialProps: first });
    rerender({ ...first, otherVoice: true });
    expect(first.showToast).not.toHaveBeenCalled();
  });
});
