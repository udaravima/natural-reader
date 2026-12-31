import { useEffect, useRef } from 'react';
import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { clipTimes, medianFirstSound } from '../../lib/speech/clipTimes';

// What Talk's three places share: the panel in the chat, the phone's (TalkPhone) and the floating one.

const VERDICTS = { speech: 'Speech', noise: 'Noise', echo: 'Its own voice', failed: 'Failed', refused: 'Refused' };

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

/** What it heard, clip by clip with the times of each stage: folded until asked for. */
export function Heard({ speech, silenceMs, settings = null, theme }) {
  const { clips, microphone = null } = speech;
  const heardList = useRef(null);
  // The list scrolls inside a fixed height; a new clip scrolls it to the bottom, where the newest is.
  useEffect(() => {
    if (heardList.current) heardList.current.scrollTop = heardList.current.scrollHeight;
  }, [clips.length]);
  const median = medianFirstSound(clips, silenceMs);
  if (!clips.length) return null;
  return (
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
  );
}

const ROUND = 'relative grid size-11 shrink-0 place-items-center rounded-full border';

/**
 * Mute with no word beside it, so the picture says how the microphone is, as on a phone call: crossed out and filled is
 * closed. `children`: drawn under the picture while it is open.
 */
export function MuteButton({ theme, speech, children = null }) {
  const { muted, toggleMute } = speech;
  return (
    <button type="button" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'}
      className={`${ROUND} ${muted ? 'border-transparent bg-blue-600 text-white hover:bg-blue-700' : `${theme.border} ${theme.bgTertiary}`}`}>
      {!muted && children}
      {muted ? <MicOff size={18} aria-hidden="true" className="relative" /> : <Mic size={18} aria-hidden="true" className="relative" />}
    </button>
  );
}

export function EndButton({ speech }) {
  return (
    <button type="button" onClick={speech.end} aria-label="End" title="End the conversation"
      className={`${ROUND} border-transparent bg-red-700 text-white hover:bg-red-800`}>
      <PhoneOff size={18} aria-hidden="true" />
    </button>
  );
}
