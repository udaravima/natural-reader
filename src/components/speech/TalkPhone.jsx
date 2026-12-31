import { useEffect, useRef, useState } from 'react';
import { ArrowUp, ChevronUp, Ellipsis, Mic, MicOff, PhoneOff, SlidersHorizontal, Square } from 'lucide-react';
import { hasOpened, talkEscape, talkNotes } from '../../lib/talkControls';
import { talkWords } from '../../lib/talkStage';
import { voiceButton } from '../../lib/voiceButtons';
import VoiceCanvas from '../chat/VoiceCanvas';
import { SpeakingSwitch } from './SpeakingSwitch';
import { EndButton, Heard, MuteButton } from './TalkParts';
import TalkStage from './TalkStage';

const FOLD_MS = 8000;                    // untouched for this long, the controls fold away again
const ROW_SCALE = .7, ROW_WIDEST = 72;   // the drawing in the slim row: against the read-aloud button's size, and in pixels
const PLACES = [['behind', 'Behind the text'], ['row', 'In a slim row']];

/**
 * Both voices behind the messages, large and faint (.talk-glow), so the text has the whole screen. ChatView puts it
 * under the list. `hidden`: the person scrolled back to read, and nothing should move under what they read.
 */
export function TalkGlow({ theme, look = {}, speech, hidden = false }) {
  const design = voiceButton(look.button);
  return (
    <div aria-hidden="true" className={`talk-glow ${speech.muted ? 'grayscale' : ''}`} data-hidden={hidden || undefined}>
      <VoiceCanvas design={design} colours={theme.voice} movement={look.movement} scale={design.loose.scale} loose hidden={hidden}
        talk={{ phase: speech.phase, muted: speech.muted, ear: speech.ear, player: speech.player }} />
    </div>
  );
}

/** A disc under the microphone that grows with what it hears: an open microphone shows, also with the glow gone. */
function MicLevel({ ear, colour }) {
  const disc = useRef(null);
  useEffect(() => {
    const timer = setInterval(() => disc.current?.style.setProperty('--loud', (ear?.current?.level ?? 0).toFixed(2)), 90);
    return () => clearInterval(timer);
  }, [ear]);
  return <span ref={disc} aria-hidden="true" className="mic-level" style={{ background: colour }} />;
}

/**
 * Talk on a phone, where the panel (TalkPanel) would take a third of the screen. The controls stand open until the
 * first words are heard. Then a pill stays over the text, or a slim row under it (`place`: 'behind' or 'row', changed
 * with `onPlace`), and its last button brings the rest back.
 * `readingBack`: the person scrolled away from the latest message. `children`: who answers and what the chat is about.
 * The others are TalkPanel's.
 */
export default function TalkPhone({ theme, speech, silenceMs, look = {}, heardBy = 'this server', settings = null,
  onSettings = null, speaking = null, place = 'behind', onPlace, readingBack = false, children = null }) {
  const { phase, muted, clips, toggleMute, end, cutIn, send } = speech;
  const untouched = clips.length === 0;      // nothing said yet
  const [open, setOpen] = useState(untouched && phase !== 'hearing');
  const box = useRef(null), opener = useRef(null), drawn = useRef(false), inside = useRef(false);

  const fold = () => { inside.current = box.current?.contains(document.activeElement) ?? false; setOpen(false); };
  // Someone is in the middle of something in there: a menu, the project window or the list of what it heard is open.
  const busy = () => hasOpened(box.current) || Boolean(box.current?.querySelector('details[open]'));
  // Or goes through it by keyboard: only talking folds it then, never the clock.
  const keyed = () => {
    const at = document.activeElement;
    return at !== box.current && Boolean(box.current?.contains(at)) && at.matches(':focus-visible');
  };

  // The focus follows the controls. At the start only if nobody has it, as in TalkPanel.
  useEffect(() => {
    const at = document.activeElement, first = !drawn.current;
    drawn.current = true;
    if (first ? !at || at === document.body : open) box.current?.focus({ preventScroll: true });
    else if (!first && inside.current) opener.current?.focus({ preventScroll: true });
  }, [open]);

  useEffect(() => {
    if (phase === 'hearing' && !busy()) fold();
  }, [phase]);

  useEffect(() => {
    if (!open) return undefined;
    const el = box.current;
    let timer = null;
    const wait = () => {
      clearTimeout(timer);
      if (!untouched) timer = setTimeout(() => (busy() || keyed() ? wait() : fold()), FOLD_MS);
    };
    const press = (e) => (el.contains(e.target) ? wait() : fold());
    wait();
    document.addEventListener('pointerdown', press);
    el.addEventListener('keydown', wait);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerdown', press);
      el.removeEventListener('keydown', wait);
    };
  }, [open, untouched]);

  const { status, hint, action } = talkWords(speech);
  const word = phase === 'thinking' ? 'Preparing' : status.replace(' · Muted', '');
  const act = action && { label: action, icon: action === 'Interrupt' ? Square : ArrowUp, run: action === 'Interrupt' ? cutIn : send };
  const notes = talkNotes(settings, heardBy);
  const row = place === 'row', design = voiceButton(look.button);
  const rowScale = Math.min(ROW_SCALE, ROW_WIDEST / (design.width + (design.end ?? 0)));
  const big = `min-w-0 flex-1 min-h-12 px-2 rounded-xl font-semibold flex items-center justify-center gap-1.5 border ${theme.border}`;
  const more = { ref: opener, type: 'button', onClick: () => setOpen(true), 'aria-expanded': open, title: 'Talk controls' };

  return (
    <div ref={box} role="group" aria-label="Talk" tabIndex={-1} data-place={row ? 'row' : 'behind'} data-open={open || undefined}
      className={`talk-phone outline-none ${theme.text}`} onKeyDown={(e) => talkEscape(e, open && !untouched ? fold : end)}>
      <p role="status" aria-atomic="true" className="sr-only">{status}</p>

      {row && (
        <div className={`talk-row flex items-center gap-1.5 ${theme.bg} ${open ? 'invisible' : ''}`}>
          <TalkStage theme={theme} look={look} speech={speech} scale={rowScale} height={46 / rowScale}
            className={design.width > 80 ? 'mx-1' : 'mx-3'} />
          <div aria-hidden="true" className="relative min-w-0 flex-1 leading-tight">
            <p className="truncate text-[15px] font-semibold">{word}</p>
            <p className={`line-clamp-2 text-xs ${theme.textSecondary}`}>{act ? `Tap to ${act.label.toLowerCase()}` : hint}</p>
          </div>
          <MuteButton theme={theme} speech={speech}><MicLevel ear={speech.ear} colour={theme.voice?.you?.out} /></MuteButton>
          <EndButton speech={speech} />
          <button {...more} aria-label="Talk controls"
            className={`grid size-11 shrink-0 place-items-center rounded-full border ${theme.border} ${theme.bgTertiary}`}>
            <Ellipsis size={18} aria-hidden="true" />
          </button>
        </div>
      )}

      {!row && !open && (
        <div className={`talk-pill flex items-center gap-0.5 rounded-full border p-1 shadow-lg ${theme.border} ${theme.bgSecondary}`}>
          <MuteButton theme={theme} speech={speech}><MicLevel ear={speech.ear} colour={theme.voice?.you?.out} /></MuteButton>
          {/* Scrolled back to read, the word goes too: only the buttons lie on the text. */}
          <button {...more} aria-label={readingBack ? 'Talk controls' : `${word}. Talk controls`}
            className="flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-full px-2 text-[15px] font-semibold">
            {!readingBack && word}
            <ChevronUp size={16} aria-hidden="true" />
          </button>
          {act && (
            <button type="button" onClick={act.run} aria-label={act.label} title={act.label}
              className={`grid size-11 shrink-0 place-items-center rounded-full ${theme.bgTertiary}`}>
              <act.icon size={act.icon === Square ? 14 : 18} fill={act.icon === Square ? 'currentColor' : 'none'} aria-hidden="true" />
            </button>
          )}
        </div>
      )}

      {open && (
        <div className={`talk-tray chat-box flex flex-col gap-2.5 rounded-3xl border p-3 shadow-2xl ${theme.border} ${theme.bgSecondary}`}>
          <div aria-hidden="true" className="px-1">
            <p className="font-semibold">{status}</p>
            <p className={`text-sm ${theme.textSecondary}`}>{hint}</p>
          </div>
          <div className="flex gap-2">
            {act && <button type="button" onClick={act.run} className={`${big} ${theme.bgTertiary}`}>{act.label}</button>}
            <button type="button" onClick={toggleMute} className={`${big} ${theme.bgTertiary}`}>
              {muted ? <Mic size={16} aria-hidden="true" /> : <MicOff size={16} aria-hidden="true" />}
              {muted ? 'Unmute' : 'Mute'}
            </button>
            <button type="button" onClick={end} className={`${big} border-transparent bg-red-700 hover:bg-red-800 text-white`}>
              <PhoneOff size={16} aria-hidden="true" /> End
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {speaking && <SpeakingSwitch theme={theme} {...speaking} className="min-w-0" />}
            {onSettings && (
              <button type="button" onClick={onSettings}
                className={`min-h-11 px-3 rounded-xl border text-xs font-bold flex items-center gap-1.5 ${theme.border} ${theme.bgTertiary} ${theme.hover}`}>
                <SlidersHorizontal size={16} aria-hidden="true" className={theme.textSecondary} /> Talk settings
              </button>
            )}
            {children}
          </div>
          <div role="radiogroup" aria-label="Where the voices show" className={`flex rounded-xl border p-0.5 text-xs font-bold ${theme.border}`}>
            {PLACES.map(([id, name]) => (
              <label key={id}
                className={`flex min-h-11 flex-1 cursor-pointer items-center justify-center rounded-lg px-2 text-center has-focus-visible:outline-3 has-focus-visible:outline-blue-500 ${(id === 'row') === row ? 'bg-blue-600 text-white' : theme.hover}`}>
                <input type="radio" name="talk-place" className="sr-only" checked={(id === 'row') === row} onChange={() => onPlace?.(id)} />
                {name}
              </label>
            ))}
          </div>
          {notes.length > 0 && <p className={`px-1 text-xs ${theme.textSecondary}`}>{notes.join(' · ')}</p>}
          <Heard theme={theme} speech={speech} silenceMs={silenceMs} settings={settings} />
        </div>
      )}
    </div>
  );
}
