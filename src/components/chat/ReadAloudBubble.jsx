import { STOP, voiceButton } from '../../lib/voiceButtons';
import VoiceCanvas from './VoiceCanvas';

/**
 * Pause, resume and stop for a chat reply being read aloud, floating so they stay in reach wherever the page is
 * scrolled. ChatView puts it above the message box; App shows it in the other views, where the reply keeps playing.
 * `look`: { button, movement } from Settings → Appearance, and `player`, a ref to the element that plays the reply,
 * which the drawing moves to. `data-own-keys`: Space and Escape on it are its own, not the narration's.
 */
export default function ReadAloudBubble({ theme, paused, onToggle, onStop, look = {}, className = '' }) {
    const action = paused ? 'Resume the read-aloud' : 'Pause the read-aloud';
    const design = voiceButton(look.button), inside = design.stop === 'in';
    return (
        <div role="group" aria-label="Reply being read aloud" data-own-keys data-paused={paused || undefined}
            className={`read-aloud-bubble flex items-center ${inside ? '' : 'gap-1.5'} ${className}`}>
            <button type="button" onClick={onToggle} aria-label={action} title={action}
                className={`relative shrink-0 rounded-full ${design.bare ? 'read-aloud-bare' : ''}`}
                style={{ width: design.width, height: design.height }}>
                <VoiceCanvas design={design} colours={theme.voice} movement={look.movement} paused={paused} player={look.player} />
            </button>
            <button type="button" onClick={onStop} aria-label="Stop the read-aloud" title="Stop the read-aloud"
                className={`relative grid shrink-0 place-items-center rounded-full ${inside ? '' : `border shadow-md ${theme.border} ${theme.bgSecondary} ${theme.text}`}`}
                style={{ width: STOP, height: STOP, ...(inside && { color: (design.own ?? theme.voice)?.icon }) }}>
                <span aria-hidden="true" className="size-3 rounded-[2px] bg-current" />
            </button>
        </div>
    );
}
