import { ask, drop, onlyThisOne, voiceOf } from './steadyVoice';

const AHEAD = 2;              // sentences synthesized before they're needed: enough to leave no gap
const HEARD_SHARE = 0.5;      // of a sentence played before it counts as heard

/**
 * One reply, read aloud a sentence at a time. It keeps its place through a pause, and knows how much was really
 * heard: `audio` is the clock for that, never the time since the reply began, which runs ahead of the sound.
 * Sentences are `{ text, end }` (pieces.js). `synthesize` and `limitMs`, how long one may take: steadyVoice.js.
 * `onTrouble({ text, reason, goesOn })`: that text has no sound. Without `goesOn` the voice is gone, and the reply
 * stops being spoken.
 */
export function createSpokenReply({
  synthesize, audio, revoke = URL.revokeObjectURL, onPlaying, onSentence, onTrouble, limitMs = () => 15000, retryMs,
}) {
  const queue = [];
  let waiting = null;     // the sentence whose sound is awaited
  let current = null;
  let heard = 0;          // where the last finished sentence ends
  let paused = false;
  let closed = false;     // nothing more is coming
  let stopped = false;
  let playedAll = false;
  let startedSound = false;
  let wake = () => {};
  const sleep = () => new Promise((resolve) => { wake = resolve; });
  let stopWaiting;
  const stopping = new Promise((resolve) => { stopWaiting = () => resolve(null); });
  const how = { synthesize, limitMs, retryMs, over: () => stopped, spoke: () => startedSound };

  const fetchAhead = () => queue.slice(0, AHEAD).forEach((item) => ask(item, synthesize));

  const stop = () => {
    stopped = true;
    [...(waiting ? [waiting] : []), ...queue.splice(0)].forEach((item) => drop(item, revoke));
    stopWaiting();
    audio.pause();
    audio.onended?.();
    wake();
  };

  const onlyThis = async (item) => {
    while (queue.length === 0 && !closed && !stopped) await sleep();   // the reply may still be being written
    return onlyThisOne(item, queue, how);
  };

  const play = (url) => new Promise((resolve) => {
    audio.onended = resolve;
    audio.onerror = resolve;
    audio.src = url;
    audio.play().then(() => {
      if (!startedSound) { startedSound = true; onPlaying?.(); }
    }, resolve);
  });

  const run = async () => {
    for (;;) {
      if (stopped) return;
      if (paused || queue.length === 0) {
        if (!paused && closed) { playedAll = true; return; }
        await sleep();
        continue;
      }
      const item = queue.shift();
      waiting = item;
      ask(item, synthesize);
      fetchAhead();
      const url = await Promise.race([voiceOf(item, how), stopping]);   // a stuck synthesis must not hold up a stop
      while (paused && !stopped) await sleep();
      if (stopped) return;
      waiting = null;
      if (!url) {
        const goesOn = item.refusal
          ? await Promise.race([onlyThis(item), stopping]) : false;
        if (stopped) return;
        onTrouble?.({ text: item.text, reason: item.refusal?.reason ?? null, goesOn });
        if (goesOn) continue;
        stop();
        return;
      }
      current = item;
      onSentence?.(item.text);
      await play(url);
      while (paused && !stopped) await sleep();
      revoke(url);
      if (stopped) return;
      heard = item.end;
      current = null;
    }
  };

  const done = run();

  return {
    done,
    add(sentence) {
      if (stopped) return;
      queue.push({ ...sentence, url: null });
      fetchAhead();
      wake();
    },
    finish() {
      closed = true;
      wake();
    },
    pause() {
      paused = true;
      audio.pause();
    },
    resume() {
      if (!paused) return;
      paused = false;
      if (current) audio.play().catch(() => {});
      wake();
    },
    stop,
    heardChars() {
      const played = current && audio.duration > 0 && audio.currentTime / audio.duration > HEARD_SHARE;
      return played ? current.end : heard;
    },
    playedAll: () => playedAll,
  };
}
