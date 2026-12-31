import { Mic, MicOff, PhoneOff } from 'lucide-react';
import { talkWords } from '../../lib/talkStage';
import TalkStage from './TalkStage';

/**
 * Talk while the chat is off screen: the same drawing, small, with what it is doing in words, Mute and End. The words
 * never go away, so an open microphone is never a surprise. App shows it wherever TalkPanel isn't.
 * `data-own-keys`: Space and Escape on it are its own, not the narration's.
 */
export default function FloatingTalk({ theme, look, speech }) {
  const { muted, toggleMute, end } = speech;
  const button = 'grid size-11 shrink-0 place-items-center rounded-full border';
  return (
    <div role="group" aria-label="Talk" data-own-keys
      className={`floating-talk relative flex items-center gap-2.5 rounded-[2.25rem] border py-2 pl-4 pr-2 shadow-lg ${theme.border} ${theme.bgSecondary} ${theme.text}`}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return;
        e.preventDefault();
        e.stopPropagation();
        end();
      }}>
      <TalkStage theme={theme} look={look} speech={speech} scale={.8} />
      <div className="relative flex flex-col items-center gap-1">
        <p role="status" aria-atomic="true" className="text-xs font-semibold">{talkWords(speech).status}</p>
        <div className="flex gap-1.5">
          {/* No word beside it here, so the picture says how the microphone is, as on a phone call: crossed out is closed. */}
          <button type="button" onClick={toggleMute} aria-label={muted ? 'Unmute' : 'Mute'} title={muted ? 'Unmute' : 'Mute'}
            className={`${button} ${muted ? 'border-transparent bg-blue-600 text-white hover:bg-blue-700' : `${theme.border} ${theme.bgTertiary}`}`}>
            {muted ? <MicOff size={18} aria-hidden="true" /> : <Mic size={18} aria-hidden="true" />}
          </button>
          <button type="button" onClick={end} aria-label="End" title="End the conversation"
            className={`${button} border-transparent bg-red-700 text-white hover:bg-red-800`}>
            <PhoneOff size={18} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
