import { Pause, Play, Square } from 'lucide-react';

/**
 * Pause, resume and stop for a chat reply being read aloud, floating so they stay in reach wherever the page is
 * scrolled. ChatView puts it above the message box; App shows it in the other views, where the reply keeps playing.
 * The bars move while it plays and hold still when it is paused, or for someone who asked for less motion
 * (index.css). `data-own-keys`: Space and Escape on it are its own, not the narration's.
 */
export default function ReadAloudBubble({ paused, onToggle, onStop, className = '' }) {
    const action = paused ? 'Resume the read-aloud' : 'Pause the read-aloud';
    return (
        <div role="group" aria-label="Reply being read aloud" data-own-keys data-paused={paused || undefined}
            className={`read-aloud-bubble flex items-center gap-1 rounded-full bg-blue-700 p-1 text-white shadow-xl ${className}`}>
            <button type="button" onClick={onToggle} aria-label={action} title={action}
                className="flex h-12 items-center gap-2 rounded-full bg-white/15 px-4 hover:bg-white/25">
                {paused ? <Play size={20} fill="currentColor" /> : <Pause size={20} fill="currentColor" />}
                <span className="read-aloud-bars" aria-hidden="true"><i /><i /><i /><i /></span>
            </button>
            <button type="button" onClick={onStop} aria-label="Stop the read-aloud" title="Stop the read-aloud"
                className="grid size-11 place-items-center rounded-full hover:bg-white/25">
                <Square size={14} fill="currentColor" />
            </button>
        </div>
    );
}
