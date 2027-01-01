/**
 * What the voice is saying of a reply right now, for the chat to follow. The chat's read-aloud and Talk say it here.
 * It is kept, not only told, so a chat that is opened in the middle of a reply finds the line.
 *
 * `get()` is null while no reply is read aloud, else one object per reply, with its `parts` that have started to sound:
 * the last one is being said.
 */
let saying = null;
const listeners = new Set();
const tell = () => [...listeners].forEach((listener) => listener());

export const nowSaying = {
  get: () => saying,
  subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  /** A reply is going to be read aloud, from its start. Whoever reads another one takes over: its `end` is ignored. */
  begin() {
    const mine = { parts: [] };
    saying = mine;
    tell();
    return {
      say(text) {
        mine.parts.push(text);
        if (saying === mine) tell();
      },
      end() {
        if (saying !== mine) return;
        saying = null;
        tell();
      },
    };
  },
};
