import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useSpeechStatus, useSpeechWindow, MIC_BLOCKED } from './useSpeechWindow';
import { listen } from '../lib/speech/listen';
import { apiFetch } from '../utils/apiFetch';

vi.mock('../lib/speech/listen', () => ({ listen: vi.fn() }));
vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));

const SETTINGS = { max_no_speech: 0.4, min_logprob: -1, language: 'en' };

const mic = () => ({ destroy: vi.fn(), pause: vi.fn(async () => {}), start: vi.fn(async () => {}) });
const baseProps = (over = {}) => ({
  apiHost: '', apiPort: '8000', settings: SETTINGS, sendMessage: vi.fn(async () => ({ sent: true })),
  stopStream: vi.fn(), synthesizeText: vi.fn(async () => null), voice: 'af_heart', speed: 1, volume: 1,
  requestTimeout: 15, ...over,
});
const transcribed = (body) => ({ ok: true, status: 200, json: async () => body });

beforeEach(() => {
  vi.resetAllMocks();
  window.HTMLMediaElement.prototype.play = vi.fn(async () => {});
  window.HTMLMediaElement.prototype.pause = vi.fn();
});

describe('useSpeechWindow', () => {
  it('opens the microphone with the server\'s settings and starts listening', async () => {
    const opened = mic();
    listen.mockResolvedValue(opened);
    const onListening = vi.fn();
    const { result } = renderHook(() => useSpeechWindow(baseProps({ onListening })));
    expect(result.current.phase).toBe('off');
    await act(async () => { await result.current.start(); });
    expect(listen.mock.calls[0][0].settings).toBe(SETTINGS);
    expect(result.current.phase).toBe('listening');
    expect(onListening).toHaveBeenCalled();
  });

  it('a clip goes to Whisper as WAV in the window\'s language, and speech becomes a turn', async () => {
    listen.mockResolvedValue(mic());
    apiFetch.mockResolvedValue(transcribed({ text: 'Hello there', no_speech: 0.02, avg_logprob: -0.2 }));
    const props = baseProps();
    const { result } = renderHook(() => useSpeechWindow(props));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(props.sendMessage).toHaveBeenCalled());
    const [path, request] = apiFetch.mock.calls[0].slice(2);
    expect(path).toBe('/v1/speech/transcriptions');
    expect(request.body.get('file').type).toBe('audio/wav');
    expect(request.body.get('language')).toBe('en');
    expect(props.sendMessage.mock.calls[0][0]).toBe('Hello there');
    expect(result.current.clips[0]).toMatchObject({ verdict: 'speech', text: 'Hello there' });
  });

  // Voice timings: a round keeps the engine's own seconds for hearing and for each spoken sentence.
  it('a round keeps what the server says each stage took', async () => {
    listen.mockResolvedValue(mic());
    apiFetch.mockResolvedValue(transcribed({
      text: 'Hello there', no_speech: 0.02, avg_logprob: -0.2, engine_seconds: 1.1, where: 'Google Cloud',
    }));
    const synthesizeText = vi.fn(async (text, { onMeta }) => {
      onMeta({ engine: 'kokoro', where: 'this server', engineSeconds: 0.4 });
      return null;
    });
    const sendMessage = vi.fn(async (text, files, { spoken }) => { spoken.onText('Hi there. '); return { sent: true }; });
    const { result } = renderHook(() => useSpeechWindow(baseProps({ synthesizeText, sendMessage })));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(result.current.clips[0]?.sentences?.[0]?.doneAt).toBeDefined());
    expect(result.current.clips[0]).toMatchObject({ heardEngineSeconds: 1.1, heardWhere: 'Google Cloud', replyWords: 2 });
    expect(result.current.clips[0].sentences[0]).toMatchObject({ engine: 'kokoro', engineSeconds: 0.4 });
  });

  it('the person\'s own Speech language wins over the window\'s', async () => {
    listen.mockResolvedValue(mic());
    apiFetch.mockResolvedValue(transcribed({ text: '', no_speech: null, avg_logprob: null }));
    const { result } = renderHook(() => useSpeechWindow(baseProps({ language: 'si' })));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    expect(apiFetch.mock.calls[0][3].body.get('language')).toBe('si');
  });

  // The Speaking switch (spec 2026-11-04-speech-choices): a tap mid-conversation, and the next clip is in that language.
  it('a language switched mid-conversation goes with the next clip, without stopping Talk', async () => {
    listen.mockResolvedValue(mic());
    apiFetch.mockResolvedValue(transcribed({ text: '', no_speech: null, avg_logprob: null }));
    const { result, rerender } = renderHook((props) => useSpeechWindow(props), { initialProps: baseProps({ language: null }) });
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(1));
    rerender(baseProps({ language: 'si' }));
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(apiFetch).toHaveBeenCalledTimes(2));
    expect(apiFetch.mock.calls.map((c) => c[3].body.get('language'))).toEqual(['en', 'si']);
    expect(listen).toHaveBeenCalledTimes(1);
    expect(result.current.phase).not.toBe('off');
  });

  it('an empty language is left for Whisper to detect', async () => {
    listen.mockResolvedValue(mic());
    apiFetch.mockResolvedValue(transcribed({ text: '', no_speech: null, avg_logprob: null }));
    const { result } = renderHook(() => useSpeechWindow(baseProps({ settings: { ...SETTINGS, language: '' } })));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(apiFetch).toHaveBeenCalled());
    expect(apiFetch.mock.calls[0][3].body.has('language')).toBe(false);
  });

  it('End releases the microphone and stops the reply', async () => {
    const opened = mic();
    listen.mockResolvedValue(opened);
    apiFetch.mockResolvedValue(transcribed({ text: 'Hello there', no_speech: 0.02, avg_logprob: -0.2 }));
    const props = baseProps({ sendMessage: vi.fn(() => new Promise(() => {})) });
    const { result } = renderHook(() => useSpeechWindow(props));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(result.current.phase).toBe('thinking'));
    act(() => { result.current.end(); });
    expect(opened.destroy).toHaveBeenCalled();
    expect(props.stopStream).toHaveBeenCalled();
    expect(result.current.phase).toBe('off');
  });

  it('leaving the window releases the microphone', async () => {
    const opened = mic();
    listen.mockResolvedValue(opened);
    const { result, unmount } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    unmount();
    expect(opened.destroy).toHaveBeenCalled();
  });

  it('a microphone that opens after the person left is released at once', async () => {
    const opened = mic();
    let open;
    listen.mockReturnValue(new Promise((resolve) => { open = resolve; }));
    const { result, unmount } = renderHook(() => useSpeechWindow(baseProps()));
    let starting;
    act(() => { starting = result.current.start(); });
    unmount();
    await act(async () => { open(opened); await starting; });
    expect(opened.destroy).toHaveBeenCalled();
  });

  it('a refused microphone says how to allow it and stays off', async () => {
    listen.mockRejectedValue(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    const showToast = vi.fn();
    const { result } = renderHook(() => useSpeechWindow(baseProps({ showToast })));
    await act(async () => { await result.current.start(); });
    expect(showToast).toHaveBeenCalledWith(MIC_BLOCKED, 5000);
    expect(result.current.phase).toBe('off');
  });

  it('Mute closes the microphone, and unmute opens it again', async () => {
    const opened = mic();
    listen.mockResolvedValue(opened);
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    await act(async () => { await result.current.toggleMute(); });
    expect(opened.pause).toHaveBeenCalled();
    expect(result.current.muted).toBe(true);
    await act(async () => { await result.current.toggleMute(); });
    expect(opened.start).toHaveBeenCalled();
    expect(result.current.muted).toBe(false);
  });

  it('gives way to another voice: the microphone closes, and unmuting asks that voice to stop first', async () => {
    const opened = mic();
    listen.mockResolvedValue(opened);
    const onListening = vi.fn();
    const { result } = renderHook(() => useSpeechWindow(baseProps({ onListening })));
    await act(async () => { await result.current.start(); });
    onListening.mockReset().mockImplementation(() => expect(opened.start).not.toHaveBeenCalled());
    opened.start.mockClear();
    await act(async () => { await result.current.giveWay(); });
    expect(opened.pause).toHaveBeenCalled();
    expect(result.current.muted).toBe(true);
    expect(opened.destroy).not.toHaveBeenCalled();
    await act(async () => { await result.current.toggleMute(); });
    expect(onListening).toHaveBeenCalledTimes(1);
    expect(opened.start).toHaveBeenCalled();
    expect(result.current.muted).toBe(false);
  });

  // The browser can take a while over the microphone. The buttons go by what the person asked for last, and nothing
  // says "Listening" before it is there.
  describe('while the microphone is opening', () => {
    /** A microphone whose openings, after the first `soon`, wait for arrive() or refuse(). */
    const slow = (soon = 1) => {
      const opened = mic(), answers = [];
      opened.start.mockImplementation(() => (opened.start.mock.calls.length <= soon ? Promise.resolve()
        : new Promise((arrive, refuse) => { answers.push({ arrive, refuse: () => refuse(Object.assign(new Error('no'), { name: 'NotAllowedError' })) }); })));
      listen.mockResolvedValue(opened);
      return { opened, arrive: () => act(async () => { answers.forEach((a) => a.arrive()); }), refuse: () => act(async () => { answers.forEach((a) => a.refuse()); }) };
    };
    const talking = async (props) => {
      const { result, unmount } = renderHook(() => useSpeechWindow(baseProps(props)));
      await act(async () => { result.current.start(); });
      return { now: () => result.current, unmount, press: (what) => act(async () => { result.current[what](); }) };
    };
    const seen = ({ phase, muted }) => ({ phase, muted });

    it('Unmute says it is starting, and listening only once it does', async () => {
      const { arrive } = slow();
      const { now, press } = await talking();
      await press('toggleMute');
      await press('toggleMute');
      expect(seen(now())).toEqual({ phase: 'starting', muted: false });
      await arrive();
      expect(seen(now())).toEqual({ phase: 'listening', muted: false });
    });

    it('a second press mutes again', async () => {
      const { opened, arrive } = slow();
      const { now, press } = await talking();
      await press('toggleMute');
      await press('toggleMute');
      opened.pause.mockClear();
      await press('toggleMute');
      expect(now().muted).toBe(true);
      expect(opened.pause).toHaveBeenCalled();
      await arrive();
      expect(seen(now())).toEqual({ phase: 'listening', muted: true });
    });

    it.each([['giveWay', true, 'listening'], ['end', false, 'off']])('an unmute overtaken by %s doesn\'t say it is listening', async (what, muted, phase) => {
      const { arrive } = slow();
      const { now, press } = await talking();
      await press('toggleMute');
      await press('toggleMute');
      await press(what);
      await arrive();
      expect(seen(now())).toEqual({ phase, muted });
    });

    it('an unmute the browser refuses is muted again and says why', async () => {
      const { refuse } = slow();
      const showToast = vi.fn();
      const { now, press } = await talking({ showToast });
      await press('toggleMute');
      await press('toggleMute');
      await refuse();
      expect(seen(now())).toEqual({ phase: 'listening', muted: true });
      expect(showToast).toHaveBeenCalledWith(MIC_BLOCKED, 5000);
      await press('toggleMute');                              // and can be asked for again
      expect(now().muted).toBe(false);
    });

    it('Mute before the library has loaded leaves the microphone closed until Unmute', async () => {
      let load;
      const opened = mic();
      listen.mockReturnValue(new Promise((done) => { load = () => done(opened); }));
      const onListening = vi.fn();
      const { now, press } = await talking({ onListening });
      await press('toggleMute');
      expect(now().muted).toBe(true);
      await act(async () => { load(); });
      expect(opened.start).not.toHaveBeenCalled();
      expect(onListening).not.toHaveBeenCalled();             // so what is read aloud goes on
      expect(seen(now())).toEqual({ phase: 'listening', muted: true });
      await press('toggleMute');
      expect(opened.start).toHaveBeenCalledTimes(1);
      expect(seen(now())).toEqual({ phase: 'listening', muted: false });
    });

    it('giving way and unmuted again before the library has loaded, it is starting, and that voice stops', async () => {
      let load;
      const opened = mic();
      listen.mockReturnValue(new Promise((done) => { load = () => done(opened); }));
      const onListening = vi.fn();
      const { now, press } = await talking({ onListening });
      await press('giveWay');
      expect(now().muted).toBe(true);
      await press('toggleMute');
      expect(seen(now())).toEqual({ phase: 'starting', muted: false });
      expect(onListening).toHaveBeenCalled();
      await act(async () => { load(); });
      expect(opened.start).toHaveBeenCalledTimes(1);
      expect(seen(now())).toEqual({ phase: 'listening', muted: false });
    });

    it('Mute while the browser asks for the first time closes it as it arrives', async () => {
      const { opened, arrive } = slow(0);
      const { now, press } = await talking();
      expect(now().phase).toBe('starting');
      await press('toggleMute');
      expect(opened.pause).toHaveBeenCalled();
      await arrive();
      expect(seen(now())).toEqual({ phase: 'listening', muted: true });
    });

    it('giving way to another voice then leaves that voice alone', async () => {
      const { opened, arrive } = slow(0);
      const onListening = vi.fn();
      const { now, press } = await talking({ onListening });
      await press('giveWay');
      expect(opened.pause).toHaveBeenCalled();
      await arrive();
      expect(onListening).not.toHaveBeenCalled();
      expect(now().muted).toBe(true);
    });

    it('stops what is read aloud by the time it arrives, not what was when Talk was pressed', async () => {
      const { arrive } = slow(0);
      const before = vi.fn(), after = vi.fn();
      const { result, rerender } = renderHook((onListening) => useSpeechWindow(baseProps({ onListening })), { initialProps: before });
      await act(async () => { result.current.start(); });
      rerender(after);
      await arrive();
      expect(before).not.toHaveBeenCalled();
      expect(after).toHaveBeenCalledTimes(1);
    });

    it('refused the first time, Talk is off, and what it had loaded is let go', async () => {
      const { opened, refuse } = slow(0);
      const showToast = vi.fn();
      const { now } = await talking({ showToast });
      await refuse();
      expect(seen(now())).toEqual({ phase: 'off', muted: false });
      expect(opened.destroy).toHaveBeenCalled();
      expect(showToast.mock.calls).toEqual([[MIC_BLOCKED, 5000]]);
    });

    it('a reply that is speaking still says so', async () => {
      const { opened, arrive } = slow();
      apiFetch.mockResolvedValue(transcribed({ text: 'Hello there', no_speech: 0.02, avg_logprob: -0.2 }));
      const { now, press } = await talking({ sendMessage: vi.fn(() => new Promise(() => {})) });
      await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
      await waitFor(() => expect(now().phase).toBe('thinking'));
      await press('toggleMute');
      await press('toggleMute');
      expect(opened.start).toHaveBeenCalledTimes(2);
      expect(seen(now())).toEqual({ phase: 'thinking', muted: false });
      await arrive();
      expect(now().phase).toBe('thinking');
    });
  });

  it('Mute does nothing when Talk is off, and the next Talk starts unmuted', async () => {
    listen.mockResolvedValue(mic());
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.toggleMute(); });
    expect(result.current.muted).toBe(false);
    await act(async () => { await result.current.start(); });
    expect(result.current.muted).toBe(false);
  });

  it('Send ends the turn now, and leaves the microphone open', async () => {
    const opened = { ...mic(), endTurn: vi.fn() };
    listen.mockResolvedValue(opened);
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    act(() => { result.current.send(); });
    expect(opened.endTurn).toHaveBeenCalledTimes(1);
    expect(opened.pause).not.toHaveBeenCalled();
  });

  it('says what the browser did with the microphone, which a phone may not do as asked', async () => {
    listen.mockResolvedValue({ ...mic(), applied: () => ({ autoGainControl: true }) });
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    expect(result.current.microphone).toBe(null);
    await act(async () => { await result.current.start(); });
    expect(result.current.microphone).toEqual({ autoGainControl: true });
  });

  it('gives the drawing both voices: the microphone\'s readings and the element that plays the reply', async () => {
    listen.mockResolvedValue(mic());
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    expect(result.current.ear.current.level).toBe(0);
    listen.mock.calls[0][0].onSound(Float32Array.from({ length: 512 }, (_, i) => 0.3 * Math.sin(i / 3)));
    expect(result.current.ear.current.level).toBeGreaterThan(0.5);
    expect(result.current.player.current).toBeInstanceOf(Audio);
  });

  it('a tap on the circle stops the reply but keeps listening', async () => {
    const opened = mic();
    listen.mockResolvedValue(opened);
    apiFetch.mockResolvedValue(transcribed({ text: 'Tell me a story', no_speech: 0.02, avg_logprob: -0.2 }));
    const props = baseProps({ sendMessage: vi.fn(() => new Promise(() => {})) });
    const { result } = renderHook(() => useSpeechWindow(props));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(props.sendMessage).toHaveBeenCalled());
    act(() => { result.current.cutIn(); });
    expect(props.stopStream).toHaveBeenCalledTimes(1);
    expect(opened.destroy).not.toHaveBeenCalled();
    expect(result.current.phase).toBe('listening');
  });

  it('keeps the screen awake while talking, and lets it sleep after', async () => {
    const lock = { release: vi.fn(async () => {}) };
    const request = vi.fn(async () => lock);
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    onTestFinished(() => { delete navigator.wakeLock; });
    listen.mockResolvedValue(mic());
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    expect(request).toHaveBeenCalledWith('screen');
    act(() => { result.current.end(); });
    await waitFor(() => expect(lock.release).toHaveBeenCalled());
  });

  it('asks again when the page comes back, since hiding it lets the screen sleep', async () => {
    const request = vi.fn(async () => ({ release: vi.fn(async () => {}) }));
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true });
    onTestFinished(() => { delete navigator.wakeLock; });
    listen.mockResolvedValue(mic());
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(request).toHaveBeenCalledTimes(2);
    act(() => { result.current.end(); });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('a screen that may not stay awake changes nothing', async () => {
    Object.defineProperty(navigator, 'wakeLock', {
      value: { request: vi.fn(async () => { throw new Error('NotAllowedError'); }) }, configurable: true,
    });
    onTestFinished(() => { delete navigator.wakeLock; });
    listen.mockResolvedValue(mic());
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    expect(result.current.phase).toBe('listening');
  });

  it('a refused clip shows the server\'s words', async () => {
    listen.mockResolvedValue(mic());
    apiFetch.mockResolvedValue({
      ok: false, status: 503, json: async () => ({ detail: { message: 'Voice input is busy.' } }),
    });
    const { result } = renderHook(() => useSpeechWindow(baseProps()));
    await act(async () => { await result.current.start(); });
    await act(async () => { listen.mock.calls[0][0].onSpeechEnded(new Float32Array(1600)); });
    await waitFor(() => expect(result.current.clips[0]?.verdict).toBe('failed'));
    expect(result.current.clips[0].error).toBe('Voice input is busy.');
  });
});

describe('useSpeechStatus', () => {
  it('reads the status when it may be used', async () => {
    apiFetch.mockResolvedValue({ ok: true, json: async () => ({ enabled: true, ready: true, window: SETTINGS }) });
    const { result } = renderHook(() => useSpeechStatus({ apiHost: '', apiPort: '8000', allowed: true }));
    await waitFor(() => expect(result.current?.enabled).toBe(true));
  });

  it('asks again while the speech model loads, so nobody has to reload', async () => {
    vi.useFakeTimers();
    onTestFinished(() => vi.useRealTimers());
    apiFetch.mockResolvedValueOnce({ ok: true, json: async () => ({ enabled: true, ready: false }) });
    apiFetch.mockResolvedValue({ ok: true, json: async () => ({ enabled: true, ready: true }) });
    const { result } = renderHook(() => useSpeechStatus({ apiHost: '', apiPort: '8000', allowed: true }));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.ready).toBe(false);
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(result.current.ready).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(9000); });
    expect(apiFetch).toHaveBeenCalledTimes(2);
  });

  it('asks nothing of a person who may not use it', () => {
    renderHook(() => useSpeechStatus({ apiHost: '', apiPort: '8000', allowed: false }));
    expect(apiFetch).not.toHaveBeenCalled();
  });
});
