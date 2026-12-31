import { talkWords } from '../../lib/talkStage';
import { voiceButton } from '../../lib/voiceButtons';
import VoiceCanvas from '../chat/VoiceCanvas';

/**
 * Both voices, drawn in the look picked under Settings → Appearance: the person's comes in, the reply's goes out
 * (lib/talkStage.js). The drawing stays the same element for the whole conversation, so a change of turn flows; the
 * button over it is there only while a tap does something.
 * `speech`: useSpeechWindow. `scale`: against the read-aloud button's size. `height`: in pixels before `scale`, the
 * look's own if left out.
 */
export default function TalkStage({ theme, look = {}, speech, scale = 1, height = null, className = '' }) {
  const design = voiceButton(look.button);
  const { action } = talkWords(speech);
  return (
    <div className={`relative shrink-0 ${speech.muted && !action ? 'grayscale opacity-70' : ''} ${className}`}
      style={{ width: (design.width + (design.end ?? 0)) * scale, height: (height ?? design.height) * scale }}>
      <VoiceCanvas design={design} colours={theme.voice} movement={look.movement} scale={scale}
        talk={{ phase: speech.phase, muted: speech.muted, ear: speech.ear, player: speech.player }} />
      {action && (
        <button type="button" onClick={action === 'Interrupt' ? speech.cutIn : speech.send} aria-label={action} title={action}
          className="absolute -inset-2 rounded-full" />
      )}
    </div>
  );
}
