import { useEffect, useRef } from 'react';
import { AudioLines, Mic, MicOff, PhoneOff, SlidersHorizontal } from 'lucide-react';
import { talkWords } from '../../lib/talkStage';
import { talkEscape, talkNotes } from '../../lib/talkControls';
import { SpeakingSwitch } from './SpeakingSwitch';
import { Heard } from './TalkParts';
import TalkStage from './TalkStage';

const STAGE_SCALE = 1.2;     // against the read-aloud button's size
const STAGE_HEIGHT = 68;     // the tallest look (lib/voiceButtons.js): the words under it stay put whichever is picked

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
  const { muted, end, toggleMute } = speech;
  const panel = useRef(null);
  // Talk just started, or the button that led back here is gone: nobody has the focus. Coming back by the menu, or
  // opening the chat beside a page, leaves it where the person put it.
  useEffect(() => {
    const active = document.activeElement;
    if (!active || active === document.body) panel.current?.focus();
  }, []);
  const button = `shrink-0 min-h-11 px-2.5 rounded-xl text-sm font-semibold flex items-center gap-1.5 border ${theme.border}`;
  const { status, hint } = talkWords(speech);
  const notes = talkNotes(settings, heardBy);

  return (
    <div ref={panel} role="group" aria-label="Talk" tabIndex={-1} className="w-full flex flex-col gap-2 outline-none"
      onKeyDown={(e) => talkEscape(e, end)}>
      <div className="flex flex-col items-center gap-2">
        <div className="flex max-w-full flex-col items-center text-center">
          <TalkStage theme={theme} look={look} speech={speech} scale={STAGE_SCALE} height={STAGE_HEIGHT} className="talk-stage" />
          {/* Over the drawing's outer edge, and above it. */}
          <div className={`relative max-w-full break-words ${theme.text}`}>
            <p role="status" aria-atomic="true" className="text-base font-semibold">{status}</p>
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

      <Heard theme={theme} speech={speech} silenceMs={silenceMs} settings={settings} />
    </div>
  );
}
