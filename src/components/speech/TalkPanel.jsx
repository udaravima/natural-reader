import { useEffect, useRef } from 'react';
import { AudioLines, Mic, MicOff, PhoneOff, SlidersHorizontal } from 'lucide-react';
import { clipTimes, medianFirstSound } from '../../lib/speech/clipTimes';
import { voiceButton } from '../../lib/voiceButtons';
import VoiceCanvas from '../chat/VoiceCanvas';
import { SpeakingSwitch } from './SpeakingSwitch';

const WORDS = {
  starting: 'Starting', listening: 'Listening', hearing: 'Hearing you', checking: 'Checking', thinking: 'Preparing reply',
  speaking: 'Speaking',
};
const CUT_IN = 'Speak or tap to interrupt.';
const MUTED_CUT_IN = 'Tap to interrupt. ';
const HINTS = {
  starting: 'Allow the microphone if your browser asks.', listening: 'Talk whenever you like.',
  hearing: 'Pause, or tap to send now.', checking: 'Speak to add more.', thinking: CUT_IN, speaking: CUT_IN,
};
const MUTED_HINT = "It can't hear you until you unmute.";
const VERDICTS = { speech: 'Speech', noise: 'Noise', echo: 'Its own voice', failed: 'Failed', refused: 'Refused' };
const STAGE_SCALE = 1.2;     // against the read-aloud button's size
const STAGE_HEIGHT = 68;     // the tallest look (lib/voiceButtons.js): the words under it stay put whichever is picked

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

/**
 * Both voices, drawn in the look picked under Settings → Appearance: the person's comes in, the reply's goes out
 * (lib/talkStage.js). The drawing stays the same element for the whole conversation, so a change of turn flows; the
 * button over it is there only while a tap does something.
 */
function Stage({ theme, look, speech, action, onAction }) {
  const design = voiceButton(look.button);
  const width = (design.width + (design.end ?? 0)) * STAGE_SCALE;
  return (
    <div className={`talk-stage relative ${speech.muted && !action ? 'grayscale opacity-70' : ''}`} style={{ width, height: STAGE_HEIGHT * STAGE_SCALE }}>
      <VoiceCanvas design={design} colours={theme.voice} movement={look.movement} scale={STAGE_SCALE}
        talk={{ phase: speech.phase, muted: speech.muted, ear: speech.ear, player: speech.player }} />
      {action && (
        <button type="button" onClick={onAction} aria-label={action} title={action} className="absolute -inset-2 rounded-full" />
      )}
    </div>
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
 * `look`: { button, movement }, the drawing picked under Settings → Appearance.
 * `settings`: what Talk listens with, the server's defaults and the person's choices (lib/speech/talkSettings.js).
 * `onSettings`: opens Settings at the Talk tab.
 * `speaking`: the Speaking switch, { value, options, onChange, onMore, autoMeans } (SpeakingSwitch), or null.
 */
export default function TalkPanel({ theme, speech, silenceMs, look = {}, heardBy = 'this server', settings = null,
  onSettings = null, speaking = null }) {
  const { phase, clips, muted, microphone = null, end, toggleMute, cutIn, send } = speech;
  const panel = useRef(null);
  const heardList = useRef(null);
  useEffect(() => { panel.current?.focus(); }, []);
  // The list scrolls inside a fixed height; a new clip scrolls it to the bottom, where the newest is.
  useEffect(() => {
    if (heardList.current) heardList.current.scrollTop = heardList.current.scrollHeight;
  }, [clips.length]);
  const median = medianFirstSound(clips, silenceMs);
  const button = `shrink-0 min-h-11 px-2.5 rounded-xl text-sm font-semibold flex items-center gap-1.5 border ${theme.border}`;
  const interruptible = phase === 'speaking' || phase === 'thinking';
  const action = interruptible ? 'Cut in' : phase === 'hearing' && !muted ? 'Send now' : null;
  const hint = muted ? `${interruptible ? MUTED_CUT_IN : ''}${MUTED_HINT}` : HINTS[phase];
  const notes = [
    heardBy && heardBy !== 'this server' && `Heard by ${heardBy}`,
    settings?.gate && `Ignoring voices ${settings.gate_db} dB quieter than yours`,
  ].filter(Boolean);

  return (
    <div ref={panel} role="group" aria-label="Talk" tabIndex={-1} className="w-full flex flex-col gap-2 outline-none"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        end();
      }}>
      <div className="talk-layout flex flex-col items-center gap-2">
        <div className="talk-middle flex max-w-full flex-col items-center text-center">
          <Stage theme={theme} look={look} speech={speech} action={action} onAction={interruptible ? cutIn : send} />
          {/* Over the drawing's outer edge, and above it. */}
          <div className={`relative max-w-full break-words ${theme.text}`}>
            <p role="status" aria-atomic="true" className="text-base font-semibold">
              {muted ? (interruptible ? `${WORDS[phase]} · Muted` : 'Muted') : WORDS[phase]}
            </p>
            {hint && <p className={`text-sm ${theme.textSecondary}`}>{hint}</p>}
            {notes.length > 0 && <p className={`text-xs ${theme.textSecondary}`}>{notes.join(' · ')}</p>}
          </div>
        </div>
        <div className="talk-buttons relative flex w-full items-center justify-center gap-1.5">
          {speaking && <SpeakingSwitch theme={theme} {...speaking} className="min-w-0" />}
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
        <details className={`w-full text-xs px-1 ${theme.text}`}>
          <summary className={`mx-auto w-fit cursor-pointer px-2 py-3 min-h-11 font-semibold ${theme.textSecondary}`}>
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
