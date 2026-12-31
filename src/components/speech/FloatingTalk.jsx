import { talkEscape } from '../../lib/talkControls';
import { talkWords } from '../../lib/talkStage';
import { EndButton, MuteButton } from './TalkParts';
import TalkStage from './TalkStage';

/**
 * Talk while the chat is off screen: the same drawing, small, with what it is doing in words, Mute and End. The words
 * never go away, so an open microphone is never a surprise. App shows it wherever TalkPanel isn't.
 * `data-own-keys`: Space and Escape on it are its own, not the narration's.
 */
export default function FloatingTalk({ theme, look, speech }) {
  return (
    <div role="group" aria-label="Talk" data-own-keys
      className={`floating-talk relative flex items-center gap-2.5 rounded-[2.25rem] border py-2 pl-4 pr-2 shadow-lg ${theme.border} ${theme.bgSecondary} ${theme.text}`}
      onKeyDown={(e) => talkEscape(e, speech.end)}>
      <TalkStage theme={theme} look={look} speech={speech} scale={.8} />
      <div className="relative flex flex-col items-center gap-1">
        <p role="status" aria-atomic="true" className="text-xs font-semibold">{talkWords(speech).status}</p>
        <div className="flex gap-1.5">
          <MuteButton theme={theme} speech={speech} />
          <EndButton speech={speech} />
        </div>
      </div>
    </div>
  );
}
