import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../utils/apiFetch';
import { refusalMessage } from '../lib/apiErrors';
import { createConversation } from '../lib/speech/conversation';
import { listen } from '../lib/speech/listen';
import { encodeWav } from '../lib/speech/wav';
import { createEar } from '../lib/voiceSignal';
import { useLatest } from './useLatest';

export const MIC_BLOCKED = "Microphone blocked: allow it in the browser's site settings";
const micRefusal = (e) => (e?.name === 'NotAllowedError' ? MIC_BLOCKED : "The microphone couldn't start.");
const CLIP_RATE = 16000;   // what the VAD hands over
const CLIP_FAILED = "The transcription server didn't answer";
const READY_POLL_MS = 3000;   // how often to ask while the speech model loads

/** /v1/speech/status, for a person who could use it: null until it answers, or if it doesn't. */
export function useSpeechStatus({ apiHost, apiPort, allowed }) {
  const [status, setStatus] = useState(null);
  useEffect(() => {
    if (!allowed) return undefined;
    let current = true;
    let timer;
    const read = async () => {
      let body = null;
      try {
        const res = await apiFetch(apiHost, apiPort, '/v1/speech/status');
        if (res.ok) body = await res.json();
      } catch { /* no answer is the answer */ }
      if (!current) return;
      setStatus(body);
      if (body?.enabled && !body.ready) timer = setTimeout(read, READY_POLL_MS);
    };
    read();
    return () => { current = false; clearTimeout(timer); };
  }, [apiHost, apiPort, allowed]);
  return status;
}

/**
 * The speech window's link to the world: the microphone, Whisper and the chat, around the conversation in
 * lib/speech/conversation.js. As with useVoiceInput, the microphone is released on every way out, a stream that
 * arrives after the person left included: a recording light left on is a privacy failure.
 * `onListening` runs when the microphone opens, at the start and after Mute: whatever is read aloud stops.
 */
export function useSpeechWindow(props) {
  const [phase, setPhase] = useState('off');
  const [clips, setClips] = useState([]);
  const [muted, setMuted] = useState(false);
  const [microphone, setMicrophone] = useState(null);   // what the browser applied: a phone may keep its own gain
  const run = useRef(null);      // { conversation, mic, audio } while it's on
  const session = useRef(0);     // bumped by every start and end: a late microphone sees a new number
  const wish = useRef(0);        // bumped by every mute, unmute and end: a slow unmute sees that it was overtaken
  const ear = useRef(null);      // the person's voice (createEar) and the reply's player, for the drawing in Talk
  const player = useRef(null);
  const awake = useRef(null);    // the screen's wake lock while talking: a phone that sleeps stops listening
  const latest = useLatest(props);

  const noteClip = useCallback((clip) => {
    setClips((all) => {
      const copy = { ...clip };
      return all.some((c) => c.id === clip.id) ? all.map((c) => (c.id === clip.id ? copy : c)) : [...all, copy];
    });
  }, []);

  const transcribe = useCallback(async (samples) => {
    const { apiHost, apiPort, settings, language } = latest.current;
    const form = new FormData();
    form.append('file', encodeWav(samples, CLIP_RATE), 'clip.wav');
    // The person's own Speech language when they chose one, so Sinhala or Tamil can be tried without a
    // redeploy; else the window's.
    const heard = language || settings.language;
    if (heard) form.append('language', heard);
    const res = await apiFetch(apiHost, apiPort, '/v1/speech/transcriptions', { method: 'POST', body: form });
    if (!res.ok) throw new Error((await refusalMessage(res)) ?? CLIP_FAILED);
    return res.json();
  }, [latest]);

  const synthesize = useCallback((text, signal, onMeta) => {
    const { synthesizeText, voice, speed, requestTimeout } = latest.current;
    return synthesizeText(text, {
      voice, speed, onMeta, signal: AbortSignal.any([signal, AbortSignal.timeout(requestTimeout * 1000)]),
    });
  }, [latest]);

  const close = useCallback(() => {
    session.current += 1;
    wish.current += 1;
    const current = run.current;
    run.current = null;
    current?.conversation.end();
    current?.mic.destroy();
    awake.current?.release().catch(() => {});
    awake.current = null;
  }, []);

  // A browser without wake locks, or one that refuses (a phone saving its battery), talks all the same.
  const keepAwake = useCallback(async () => {
    const mine = session.current;
    let lock;
    try { lock = await navigator.wakeLock?.request('screen'); } catch { return; }
    if (!lock) return;
    if (mine !== session.current) { lock.release().catch(() => {}); return; }   // ended meanwhile
    awake.current = lock;
  }, []);

  const start = useCallback(async () => {
    if (run.current) return;
    session.current += 1;
    const mine = session.current;
    const { settings, showToast, onListening } = latest.current;
    setPhase('starting');
    setClips([]);
    const audio = new Audio();
    player.current = audio;
    ear.current = createEar();
    audio.volume = latest.current.volume;
    const conversation = createConversation({
      settings,
      transcribe,
      synthesize,
      audio,
      send: (text, { heard, onStart, onText }) => latest.current.sendMessage(text, [], {
        spoken: { onStart, onText }, ...(heard ? { heard } : {}),
      }),
      abort: () => latest.current.stopStream(),
      onChange: setPhase,
      onClip: noteClip,
    });
    let mic;
    try {
      mic = await listen({
        settings,
        onSpeechStarted: conversation.speechStarted,
        onSpeechFailed: conversation.speechFailed,
        onSpeechEnded: conversation.speechEnded,
        onSound: (frame) => ear.current.hear(frame),
      });
    } catch (e) {
      if (mine !== session.current) return;
      setPhase('off');
      showToast?.(micRefusal(e), 5000);
      return;
    }
    if (mine !== session.current) { mic.destroy(); return; }   // gave up meanwhile
    run.current = { conversation, mic, audio };
    setMicrophone(mic.applied?.() ?? null);
    onListening?.();
    conversation.begin();
    keepAwake();
  }, [latest, transcribe, synthesize, noteClip, keepAwake]);

  const end = useCallback(() => {
    close();
    setPhase('off');
    setMuted(false);
  }, [close]);

  const toggleMute = useCallback(async () => {
    const { mic, conversation } = run.current ?? {};
    if (!mic) return;
    wish.current += 1;
    const mine = wish.current;
    if (!muted) {
      setMuted(true);
      await mic.pause();
      return;
    }
    latest.current.onListening?.();
    conversation.wake();
    try {
      await mic.start();
    } catch (e) {
      if (mine === wish.current) latest.current.showToast?.(micRefusal(e), 5000);
      return;
    }
    if (mine === wish.current) setMuted(false);   // else muted or ended while the browser opened the microphone
  }, [muted, latest]);

  /** Something else in the app is read aloud: Talk goes quiet and its microphone closes, until the person unmutes. */
  const giveWay = useCallback(async () => {
    const current = run.current;
    if (!current) return;
    wish.current += 1;
    current.conversation.rest();
    setMuted(true);
    await current.mic.pause();
  }, []);

  const cutIn = useCallback(() => { run.current?.conversation.cutIn(); }, []);

  /** Send: the person says they're done, when a noisy room would hold the turn open. The microphone stays open. */
  const send = useCallback(() => { run.current?.mic.endTurn?.(); }, []);

  // Hiding the page lets the screen sleep again: ask again when it comes back.
  useEffect(() => {
    const again = () => { if (run.current && document.visibilityState === 'visible') keepAwake(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [keepAwake]);

  useEffect(() => close, [close]);

  return { phase, clips, muted, microphone, ear, player, start, end, toggleMute, giveWay, cutIn, send };
}
