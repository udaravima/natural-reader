import { useEffect, useEffectEvent, useMemo, useRef } from 'react';
import { talkSettings } from '../lib/speech/talkSettings';
import { useSpeechWindow } from './useSpeechWindow';

const GAVE_WAY = 'Talk is muted while something else is read aloud. Press Unmute to go on talking.';

/**
 * Talk, for the whole app: it is held by App and not by the chat, so a conversation goes on when the Reader or the
 * Library is opened. Null for someone who may not use it, which also ends one under way: signing out closes the
 * microphone here, since no screen does it by going away.
 *
 * `status`: /v1/speech/status. `choices`: the person's own Talk settings, on top of the server's.
 * `sessionId`: the chat on screen. `otherVoice`: something else in the app is being read aloud.
 * The rest goes to useSpeechWindow.
 */
export function useTalk({ allowed, status, choices, sessionId = null, otherVoice = false, onOpenSettings = null, ...link }) {
  const defaults = status?.window;
  const settings = useMemo(() => (defaults ? talkSettings(defaults, choices) : undefined), [defaults, choices]);
  const speech = useSpeechWindow({ ...link, settings });
  const { end, giveWay } = speech;

  // Another chat opened, or the right to talk gone: the conversation belongs to the chat it began in. A new chat
  // getting its id from the first thing said is that same chat.
  const chat = useRef(sessionId);
  useEffect(() => {
    const before = chat.current;
    chat.current = sessionId;
    if (!allowed || (before !== null && sessionId !== before)) end();
  }, [allowed, sessionId, end]);

  // One voice at a time. Only its beginning counts: Talk started over a narration stops that narration instead.
  const quiet = useEffectEvent(() => {
    if (speech.phase === 'off' || speech.phase === 'starting') return;
    if (!speech.muted) link.showToast?.(GAVE_WAY, 5000);
    giveWay();
  });
  useEffect(() => { if (otherVoice) quiet(); }, [otherVoice]);

  return allowed ? { speech, status, settings, onOpenSettings } : null;
}
