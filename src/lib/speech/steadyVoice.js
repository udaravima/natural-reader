/**
 * A voice that doesn't lose text, for the chat's read-aloud and Talk. A part without a sound used to be passed over in
 * silence. Now it is asked for again, and what still fails is told.
 *
 * An item is `{ text }`, and gets `url` (a promise: a blob URL, or null), `refusal` and `giveUp` here. `how` is
 * `{ synthesize, limitMs, retryMs, over, spoke }`: `synthesize(text, signal, onRefused)` resolves to a blob URL or null,
 * and calls `onRefused({ status, reason })` when the server answered with an error. `over()`: nobody waits any more.
 * `spoke()`: the voice has said something in this reading.
 */
const TRIES = 2;
const RETRY_MS = 1000;   // a server that was only restarting, or a network that blinked
// Kokoro answers 500 to a text without a sound (a line of signs) and when it is broken, Google's refusal is a 422.
const ABOUT_TEXT = new Set([400, 413, 422, 500]);
const LOOK_AHEAD = 5;    // items asked whether the voice works

/** Asks for an item's sound, once. No time limit yet: asked for ahead, it may wait behind others at the server. */
export function ask(item, synthesize) {
  if (item.url) return;
  const controller = new AbortController();
  item.refusal = null;
  item.giveUp = () => controller.abort();
  item.url = Promise.resolve(synthesize(item.text, controller.signal, (refusal) => { item.refusal = refusal; }))
    .catch(() => null);
}

const inTime = async (item, { synthesize, limitMs }) => {
  ask(item, synthesize);
  const limit = setTimeout(item.giveUp, limitMs());
  const url = await item.url;
  clearTimeout(limit);
  return url;
};

/** The sound of the item whose turn it is, or null when it has none after a second try. */
export async function voiceOf(item, how) {
  const failedAhead = Boolean(item.refusal);
  for (let tries = 1; ; tries += 1) {
    const url = await inTime(item, how);
    if (url || tries === TRIES || how.over()) return url;
    // No access, too much used: the same again, unless that answer is from before its turn.
    if (item.refusal?.status < 500 && !(failedAhead && tries === 1)) return null;
    await new Promise((resolve) => { setTimeout(resolve, how.retryMs ?? RETRY_MS); });
    if (how.over()) return null;
    item.url = null;
  }
}

/**
 * `item` has no sound: is it only that one? Then it may be passed over, and told. Two things must say so:
 * the server answered with an error that can be about the text, and the voice works, because one of the `later` items
 * has a sound, or when none is left, one before it had (`how.spoke()`). Anything else is the voice's own trouble: no
 * answer, a server that restarts (502 from the proxy), no access, too much used.
 */
export async function onlyThisOne(item, later, how) {
  if (!ABOUT_TEXT.has(item.refusal?.status)) return false;
  if (later.length === 0) return how.spoke();
  for (const other of later.slice(0, LOOK_AHEAD)) {
    if (await inTime(other, how)) return true;
    const { refusal } = other;
    other.url = null;   // asked for anew when its turn comes
    if (how.over() || !ABOUT_TEXT.has(refusal?.status)) return false;
  }
  return false;
}

/** Ends the request under way, if there is one, and frees the sound. */
export function drop(item, revoke) {
  item.giveUp?.();
  item.url?.then((url) => { if (url) revoke(url); });
}

export const partMissed = (text) => {
  const letters = [...text];
  return `This part couldn't be read aloud: “${letters.length > 60 ? `${letters.slice(0, 60).join('').trimEnd()}…` : text}”`;
};

export const whySilent = (reason) => (reason ? reason.replace(/[^.!?]$/, '$&.') : "The voice didn't answer.");
