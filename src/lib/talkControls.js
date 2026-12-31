// Something opened from Talk's controls: a menu, or the window for choosing projects, which lies in them too.
const OPENED = '[aria-haspopup][aria-expanded="true"], dialog[open]';
export const hasOpened = (controls) => Boolean(controls?.querySelector(OPENED));

/** Escape in Talk: whatever is open has it first, else `act`, and never the page under it (there it stops the narration). */
export function talkEscape(e, act) {
    if (e.key !== 'Escape' || hasOpened(e.currentTarget)) return;
    e.preventDefault();
    e.stopPropagation();
    act();
}

/** What the person should know about how it listens: who hears them, when not this server, and the voice gate. */
export const talkNotes = (settings, heardBy) => [
    heardBy && heardBy !== 'this server' && `Heard by ${heardBy}`,
    settings?.gate && `Ignoring voices ${settings.gate_db} dB quieter than yours`,
].filter(Boolean);
