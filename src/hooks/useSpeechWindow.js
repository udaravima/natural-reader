import { useCallback, useEffect, useRef, useState } from 'react';
import { apiFetch } from '../utils/apiFetch';
import { refusalMessage } from '../lib/apiErrors';
import { createConversation } from '../lib/speech/conversation';
import { listen } from '../lib/speech/listen';
import { encodeWav } from '../lib/speech/wav';
import { partMissed, whySilent } from '../lib/speech/steadyVoice';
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
 *
 * `muted` is what the person asked for last, from the moment Talk is pressed, so the button always says what its next
 * press does. The microphone follows, as soon as the browser lets it; until it is open, `phase` says 'starting'.
 */
export function useSpeechWindow(props) {
  const [phase, setPhase] = useState('off');
  const [opening, setOpening] = useState(false);   // unmuted, and the browser hasn't given the microphone yet
  const [clips, setClips] = useState([]);
  const [muted, setMuted] = useState(false);
  const [microphone, setMicrophone] = useState(null);   // what the browser applied: a phone may keep its own gain
  const run = useRef(null);      // { conversation, mic, audio, begun } while it's on. `mic` is null until it has loaded
  const hush = useRef(false);    // `muted`, for code that can't wait for a render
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

  const synthesize = useCallback((text, signal, onMeta, onRefused) => {
    const { synthesizeText, voice, speed } = latest.current;
    return synthesizeText(text, { voice, speed, onMeta, onRefused, signal });
  }, [latest]);

  const tellTrouble = useCallback(({ text, reason, goesOn }) => {
    latest.current.showToast?.(goesOn ? partMissed(text) : `${whySilent(reason)} The rest of this reply is written in the chat.`, 6000);
  }, [latest]);

  const close = useCallback(() => {
    session.current += 1;
    wish.current += 1;
    const current = run.current;
    run.current = null;
    current?.conversation.end();
    current?.mic?.destroy();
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

  const mute = useCallback((quiet) => {
    wish.current += 1;
    hush.current = quiet;
    setMuted(quiet);
    setOpening(false);
    return wish.current;
  }, []);

  const end = useCallback(() => {
    close();
    setPhase('off');
    mute(false);
  }, [close, mute]);

  const start = useCallback(async () => {
    if (run.current) return;
    session.current += 1;
    const mine = session.current;
    const { settings } = latest.current;
    setPhase('starting');
    setClips([]);
    mute(false);
    const audio = new Audio();
    player.current = audio;
    ear.current = createEar();
    audio.volume = latest.current.volume;
    const conversation = createConversation({
      settings,
      transcribe,
      synthesize,
      limitMs: () => latest.current.requestTimeout * 1000,
      onTrouble: tellTrouble,
      audio,
      send: (text, { heard, onStart, onText }) => latest.current.sendMessage(text, [], {
        spoken: { onStart, onText }, ...(heard ? { heard } : {}),
      }),
      abort: () => latest.current.stopStream(),
      onChange: setPhase,
      onClip: noteClip,
    });
    const talk = { conversation, mic: null, audio, begun: false };
    run.current = talk;
    try {
      const mic = await listen({
        settings,
        onSpeechStarted: conversation.speechStarted,
        onSpeechFailed: conversation.speechFailed,
        onSpeechEnded: conversation.speechEnded,
        onSound: (frame) => ear.current.hear(frame),
      });
      if (mine !== session.current) { mic.destroy(); return; }   // gave up meanwhile
      talk.mic = mic;
      if (!hush.current) await mic.start();   // muted while it loaded, it opens with Unmute
    } catch (e) {
      if (mine !== session.current) return;
      end();
      latest.current.showToast?.(micRefusal(e), 5000);
      return;
    }
    if (mine !== session.current) return;
    talk.begun = true;
    setOpening(false);
    setMicrophone(talk.mic.applied?.() ?? null);
    if (!hush.current) latest.current.onListening?.();
    conversation.begin();
    keepAwake();
  }, [latest, transcribe, synthesize, tellTrouble, noteClip, keepAwake, mute, end]);

  const toggleMute = useCallback(async () => {
    const current = run.current;
    if (!current) return;
    const quiet = !hush.current;
    const mine = mute(quiet);
    if (quiet) { await current.mic?.pause(); return; }
    current.conversation.wake();
    latest.current.onListening?.();
    setOpening(true);
    if (!current.mic) return;   // still loading: start() opens it
    try {
      await current.mic.start();
    } catch (e) {
      if (mine !== wish.current) return;   // muted or ended while the browser asked
      mute(true);
      latest.current.showToast?.(micRefusal(e), 5000);
      return;
    }
    if (mine !== wish.current) return;
    setOpening(false);
    setMicrophone(current.mic.applied?.() ?? null);
  }, [latest, mute]);

  /** Something else in the app is read aloud: Talk goes quiet and its microphone closes, until the person unmutes. */
  const giveWay = useCallback(async () => {
    const current = run.current;
    if (!current) return;
    mute(true);
    current.conversation.rest();
    await current.mic?.pause();
  }, [mute]);

  const cutIn = useCallback(() => { run.current?.conversation.cutIn(); }, []);

  /** Send: the person says they're done, when a noisy room would hold the turn open. The microphone stays open. */
  const send = useCallback(() => { run.current?.mic?.endTurn?.(); }, []);

  // Hiding the page lets the screen sleep again: ask again when it comes back.
  useEffect(() => {
    const again = () => { if (run.current?.begun && document.visibilityState === 'visible') keepAwake(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [keepAwake]);

  useEffect(() => close, [close]);

  // Only "Listening" would be untrue before the microphone is open: a reply under way goes on speaking.
  const shown = opening && phase === 'listening' ? 'starting' : phase;
  return { phase: shown, clips, muted, microphone, ear, player, start, end, toggleMute, giveWay, cutIn, send };
}
