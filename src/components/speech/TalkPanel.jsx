import { useEffect, useRef } from 'react';
import { AudioLines, Loader2, Mic, MicOff, PhoneOff, SlidersHorizontal } from 'lucide-react';
import { clipTimes, medianFirstSound } from '../../lib/speech/clipTimes';
import { SpeakingSwitch } from './SpeakingSwitch';

const WORDS = {
  starting: 'Starting', listening: 'Listening', hearing: 'Hearing you', checking: 'Checking', thinking: 'Preparing reply',
  speaking: 'Speaking',
};
const CUT_IN = 'Speak to interrupt the reply.';
const HINTS = {
  starting: 'Allow the microphone if your browser asks.', listening: 'Talk whenever you like.',
  hearing: 'Pause to send automatically.', thinking: CUT_IN, speaking: CUT_IN,
};
const MUTED_HINT = "It can't hear you until you unmute.";
const VERDICTS = { speech: 'Speech', noise: 'Noise', echo: 'Its own voice', failed: 'Failed', refused: 'Refused' };
const COLOURS = {
  listening: 'bg-blue-700', hearing: 'bg-blue-600', checking: 'bg-slate-700', thinking: 'bg-slate-700',
  speaking: 'bg-blue-600',
};
const LEVEL_GROWTH = 0.45;   // how far the halo grows at full voice, as a share of the circle

const secs = (value) => (value == null ? '–' : `${value.toFixed(2)} s`);

const where = (name, place) => [name, place && `(${place})`].filter(Boolean).join(' ');

/** A clip's three stages as text: the browser's time first, then what the server and the reply say about it. */
function stageLines(clip, t) {
  const heard = [secs(t.whisper)];
  if (t.heardEngine != null) {
    heard.push(`${where(clip.heardBy, t.heardWhere) || 'engine'} ${secs(t.heardEngine)}`,
      `upload and wait ${secs(t.heardRest)}`);
  }
  const model = [secs(t.model)];
  if (t.firstWord != null) model.push(`first word ${secs(t.firstWord)}`);
  if (t.reply != null) model.push(`whole reply ${secs(t.reply)}`);
  if (t.wordsPerSecond != null) model.push(`${Math.round(t.wordsPerSecond)} words/s`);
  const voice = [secs(t.voice)];
  if (t.voiceEngine != null) {
    voice.push(`${where(t.voiceBy, t.voiceWhere) || 'engine'} ${secs(t.voiceEngine)}`, `network ${secs(t.voiceRest)}`);
  }
  if (t.sentences > 0) voice.push(`${t.sentences} sentence${t.sentences === 1 ? '' : 's'}`);
  if (t.sentences > 1) voice.push(`slowest ${secs(t.slowestSentence)}`);
  return [
    { key: 'heard', label: 'Heard', text: heard.join(' · ') },
    { key: 'model', label: 'Model', text: model.join(' · ') },
    { key: 'voice', label: 'Voice', text: voice.join(' · ') },
  ];
}

function ClipRow({ clip, silenceMs, theme }) {
  const times = clipTimes(clip, silenceMs);
  return (
    <li data-testid={`clip-${clip.id}`} className={`py-2 border-t ${theme.border}`}>
      <p className="flex flex-wrap gap-x-2">
        <span className="font-bold">{VERDICTS[clip.verdict] ?? 'Checking'}</span>
        <span className="min-w-0 break-words">{clip.text || clip.error}</span>
      </p>
      <p className={theme.textSecondary}>
        {`Speech ${(clip.speechMs / 1000).toFixed(2)} s · no-speech ${clip.scores?.noSpeech?.toFixed(2) ?? '–'}`}
        {` · confidence ${clip.scores?.avgLogprob?.toFixed(2) ?? '–'}`}
      </p>
      {(clip.heardIn || clip.heardBy) && (
        <p className={theme.textSecondary}>
          {['Heard', clip.heardIn && `in ${clip.heardIn}`, clip.heardBy && `by ${clip.heardBy}`].filter(Boolean).join(' ')}
        </p>
      )}
      {/* One line a stage, the slowest marked: where the wait before the first sound went. */}
      {stageLines(clip, times).map(({ key, label, text }) => (
        <p key={key} className={`tabular-nums ${theme.textSecondary}`}>
          <span data-testid={times.slowest === key ? `clip-${clip.id}-slowest` : undefined}
            className={times.slowest === key ? 'font-bold text-amber-600' : 'font-bold'}>
            {label}
          </span>
          {` ${text}`}
          {times.slowest === key && ' · slowest'}
        </p>
      ))}
      <p className={`tabular-nums ${theme.textSecondary}`}>{`First sound ${secs(times.firstSound)} after you stopped`}</p>
    </li>
  );
}

/** The circle: its colour is the phase, and its halo grows with the voice (the `--level` the microphone sets). */
function Orb({ phase, muted, orbRef }) {
  const colour = muted ? 'bg-slate-500' : (COLOURS[phase] ?? 'bg-slate-500');
  const busy = ['starting', 'checking', 'thinking'].includes(phase);
  const Icon = muted ? MicOff : busy ? Loader2 : phase === 'speaking' ? AudioLines : Mic;
  return (
    <span className="relative w-11 h-11 shrink-0 flex items-center justify-center">
      <span ref={orbRef} aria-hidden="true"
        className={`absolute inset-0 rounded-full opacity-30 motion-safe:transition-transform duration-75 motion-reduce:hidden ${colour}`}
        style={{ transform: `scale(calc(1 + var(--level, 0) * ${LEVEL_GROWTH}))` }} />
      <span aria-hidden="true" className={`relative w-11 h-11 rounded-full flex items-center justify-center text-white ${
        colour}`}>
        <Icon size={20} className={busy && !muted ? 'motion-safe:animate-spin' : undefined} />
      </span>
    </span>
  );
}

/** Talk, beside the typing box: it starts the conversation at once, or says what it's waiting for. */
export function TalkButton({ theme, status, selectedModel, busy, onStart }) {
  let why = null;
  if (status?.state === 'error') why = "Voice input isn't working right now. Ask your admin";
  else if (!status?.ready) why = 'The speech model is getting ready';
  else if (!selectedModel) why = 'Pick a model first';
  else if (busy) why = 'Wait for the reply to finish';
  return (
    <button type="button" onClick={onStart} disabled={Boolean(why)} aria-label="Talk"
      title={why ?? 'Talk: a spoken conversation, back and forth'}
      className={`p-3 rounded-xl border ${theme.border} ${theme.bgTertiary} ${theme.textSecondary} hover:text-blue-500 transition-colors disabled:opacity-50`}>
      <AudioLines size={18} />
    </button>
  );
}

/**
 * The conversation's controls, in place of the typing box while it runs; the chat above shows its words. It holds no
 * state of its own: the conversation lives in useSpeechWindow.
 */
/**
 * `settings`: what Talk listens with, the server's defaults and the person's choices (lib/speech/talkSettings.js).
 * `onSettings`: opens Settings at the Talk tab.
 * `speaking`: the Speaking switch, { value, options, onChange, onMore, autoMeans } (SpeakingSwitch), or null.
 */
export default function TalkPanel({ theme, speech, silenceMs, orbRef, heardBy = 'this server', settings = null,
  onSettings = null, speaking = null }) {
  const { phase, clips, muted, microphone = null, end, toggleMute, cutIn, send } = speech;
  const panel = useRef(null);
  const heardList = useRef(null);
  useEffect(() => { panel.current?.focus(); }, []);
  // The list scrolls inside a fixed height; a new clip scrolls it to the bottom, where the newest is.
  useEffect(() => {
    if (heardList.current) heardList.current.scrollTop = heardList.current.scrollHeight;
  }, [clips.length]);
  // A muted microphone sends no more frames: the halo would stay where the last one left it.
  useEffect(() => { if (muted) orbRef?.current?.style.setProperty('--level', '0'); }, [muted, orbRef]);
  const median = medianFirstSound(clips, silenceMs);
  const hint = muted ? MUTED_HINT : HINTS[phase];
  const button = `min-h-11 px-2.5 rounded-xl text-sm font-semibold flex items-center gap-1.5 border ${theme.border}`;
  const interruptible = phase === 'speaking' || phase === 'thinking';
  const action = interruptible ? 'Cut in' : phase === 'hearing' && !muted ? 'Send now' : null;
  const orb = <Orb phase={phase} muted={muted} orbRef={orbRef} />;

  return (
    <div ref={panel} role="group" aria-label="Talk" tabIndex={-1} className="flex flex-col gap-2 outline-none"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        end();
      }}>
      <div className="flex flex-wrap items-center gap-2">
        {/* Reserve a fixed action slot so a phase change doesn't move controls under a thumb. */}
        <div className="flex items-center gap-2 flex-1 min-w-[min(100%,16rem)]">
          <div className="grid place-items-center w-20 min-h-[72px] shrink-0">
            {action ? (
              <button type="button" onClick={interruptible ? cutIn : send}
                className="flex flex-col items-center justify-center w-full min-h-[72px] gap-1 rounded-xl text-xs text-blue-600 font-semibold hover:bg-blue-500/10">
                {orb}
                {action}
              </button>
            ) : orb}
          </div>
          <div className={`min-w-0 flex-1 break-words ${theme.text}`}>
            <p role="status" aria-atomic="true" className="text-base font-semibold">
              {muted ? (interruptible ? `${WORDS[phase]} · Muted` : 'Muted') : WORDS[phase]}
            </p>
            {hint && <p className={`text-xs ${theme.textSecondary}`}>{hint}</p>}
            {heardBy && heardBy !== 'this server' && (
              <p className={`text-xs ${theme.textSecondary}`}>{`Heard by ${heardBy}`}</p>
            )}
            {settings?.gate && (
              <p className={`text-xs ${theme.textSecondary}`}>{`Ignoring voices ${settings.gate_db} dB quieter than yours`}</p>
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {speaking && <SpeakingSwitch theme={theme} {...speaking} />}
          {onSettings && (
            <button type="button" onClick={onSettings} aria-label="Talk settings" title="Talk settings"
              className={`${button} ${theme.bgTertiary} ${theme.text}`}>
              <SlidersHorizontal size={16} aria-hidden="true" />
            </button>
          )}
          <button type="button" onClick={toggleMute} className={`${button} ${theme.bgTertiary} ${theme.text}`}>
            {muted ? <Mic size={16} aria-hidden="true" /> : <MicOff size={16} aria-hidden="true" />}
            {muted ? 'Unmute' : 'Mute'}
          </button>
          <button type="button" onClick={end} className={`${button} bg-red-700 hover:bg-red-800 text-white`}>
            <PhoneOff size={16} aria-hidden="true" /> End
          </button>
        </div>
      </div>

      {clips.length > 0 && (
        <details className={`w-full text-xs rounded-xl border px-3 ${theme.border} ${theme.text}`}>
          <summary className="cursor-pointer py-3 min-h-11 font-semibold">
            {`What it heard (${clips.length})`}
            {median != null && ` · typical first sound ${secs(median)}`}
          </summary>
          <button type="button" className="mt-2 underline"
            onClick={() => navigator.clipboard?.writeText(JSON.stringify({
              settings,
              microphone,
              clips: clips.map((clip) => ({ ...clip, times: clipTimes(clip, silenceMs) })),
            }, null, 2))}>
            Copy numbers
          </button>
          {settings?.auto_gain === false && microphone?.autoGainControl === true && (
            <p className={`mt-2 ${theme.textSecondary}`}>
              Automatic gain is still on: this browser kept it, so other voices in the room are harder to ignore.
            </p>
          )}
          <ul ref={heardList} className="mt-2 max-h-48 overflow-y-auto overscroll-contain">
            {clips.map((clip) => <ClipRow key={clip.id} clip={clip} silenceMs={silenceMs} theme={theme} />)}
          </ul>
        </details>
      )}
    </div>
  );
}
