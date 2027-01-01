import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { calm } from '../lib/reveal';
import { nowSaying } from '../lib/speech/nowSaying';
import { findSaid, wordsOf } from '../lib/speech/saidPlace';

const AT_END = 80;            // px from the end that still count as being there
const OWN_SCROLL_MS = 1000;   // how long a smooth scroll of ours may take: on its way, nobody has scrolled away
const THEIR_PRESS_MS = 1000;  // how soon after a press what opens is theirs
const THEIRS = ['wheel', 'touchmove', 'pointerdown', 'keydown'];

const toEnd = (list) => list.scrollHeight - list.scrollTop - list.clientHeight;

/** Where a place in the text is on the screen. Null: React has replaced that text since. */
function boxOf({ node, at }) {
  if (!node.isConnected || at >= node.length) return null;
  const range = document.createRange();
  range.setStart(node, at);
  range.setEnd(node, at + 1);
  return range.getBoundingClientRect();
}

/** The part of the list that is comfortable to read in: not at its edges, nor under the controls over its end. */
function readable(list) {
  const box = list.getBoundingClientRect();
  const margin = Math.min(48, box.height * 0.12);
  const covered = Math.min(parseFloat(getComputedStyle(list).paddingBottom) || 0, box.height / 3);
  return { top: box.top + margin, bottom: box.bottom - Math.max(margin, covered), start: box.top + box.height * 0.3 };
}

/**
 * Keeps the chat where the person is: at the end while a reply is written, and at the line being said while one is read
 * aloud, by the read-aloud button or by Talk. A reply is written many times faster than it is said, so staying at the
 * end left the voice far above the screen.
 *
 * Whoever scrolls away is left alone (`away`) until they scroll back, call `back()`, send a message or start a voice.
 *
 * `listRef`: what scrolls. `chatId`: another one starts at its end. `voicedId`: the message read aloud, or null for the
 * latest reply. A message carries `data-message-id`, and a reply's text `data-reply-text`.
 */
export function useFollowReply({ listRef, chatId, messages, voicedId = null }) {
  const [away, setAwayState] = useState(false);
  const awayRef = useRef(false);
  const atEnd = useRef(true);        // the chat was last left at its end, so what is written next pushes it on
  const ourScroll = useRef(0);       // until when a smooth scroll of ours may be under way
  const theirs = useRef(-Infinity);  // when the person last scrolled or pressed something in the list
  const voice = useSyncExternalStore(nowSaying.subscribe, nowSaying.get);   // one object per reply read aloud
  const line = useRef({});           // the part being said, on the page: { voice, parts, place }
  const newest = messages.findLast((m) => m.role === 'assistant')?.id ?? null;
  const readId = useRef(null);
  readId.current = voicedId ?? newest;

  const setAway = useCallback((next) => {
    awayRef.current = next;
    setAwayState(next);
  }, []);

  /**
   * The top and bottom of what is being said, on the screen: of the reply's first line until it is found there. Null
   * without a voice, and while the reply has no text yet: it may think for long, or look things up.
   */
  const spot = useCallback(() => {
    const now = nowSaying.get();
    const turn = now && [...listRef.current.querySelectorAll('[data-message-id]')].find((el) => el.dataset.messageId === readId.current);
    const texts = turn?.querySelectorAll('[data-reply-text]');
    if (!texts?.length) return null;
    if (line.current.voice !== now) line.current = { voice: now, parts: 0, place: null };
    const seen = line.current;
    const lost = seen.place && !boxOf(seen.place.start);
    if (seen.parts < now.parts.length || lost) {
      const words = wordsOf(texts);
      if (lost) {
        const { index } = seen.place;
        const near = words[Math.min(index, words.length - 1)];
        seen.place = findSaid(words, now.parts[seen.parts - 1], Math.max(0, index - 20))
          ?? (near ? { ...seen.place, start: near, end: near } : null);
      }
      // Each part in its turn, also those said before the chat was opened.
      for (; seen.parts < now.parts.length; seen.parts += 1) {
        seen.place = findSaid(words, now.parts[seen.parts], seen.place?.next) ?? seen.place;
      }
    }
    const start = seen.place && boxOf(seen.place.start);
    if (start) return { top: start.top, bottom: Math.max(start.bottom, boxOf(seen.place.end)?.bottom ?? 0) };
    const { top, bottom } = texts[0].getBoundingClientRect();
    return { top, bottom: Math.min(bottom, top + 40) };
  }, [listRef]);

  const scrollTo = useCallback((top, smooth = false) => {
    const list = listRef.current;
    const end = list.scrollHeight - list.clientHeight;
    const target = Math.max(0, Math.min(top, end));
    atEnd.current = target >= end - 1;
    if (Math.abs(target - list.scrollTop) < 1) return;
    const glide = smooth && !calm() && Boolean(list.scrollTo);
    if (!glide) { list.scrollTop = target; return; }
    ourScroll.current = performance.now() + OWN_SCROLL_MS;
    list.scrollTo({ top: target, behavior: 'smooth' });
  }, [listRef]);

  /**
   * The list has more in it, or another height: whoever is at its end goes on, as far as the voice allows if they are
   * with it. An empty chat starts at its top, where it asks who to talk to.
   */
  const settle = useCallback(() => {
    const list = listRef.current;
    if (!list?.querySelector('[data-message-id]')) return;
    if (awayRef.current && !atEnd.current) return;
    const at = awayRef.current ? null : spot();
    if (!at) scrollTo(list.scrollHeight);
    else if (atEnd.current) scrollTo(Math.max(list.scrollTop, list.scrollTop + at.top - readable(list).top));
  }, [listRef, scrollTo, spot]);

  /** To what is being said, unless it can be read where it is; without a voice, to the end. */
  const follow = useCallback(() => {
    const list = listRef.current;
    if (!list || awayRef.current) return;
    const at = spot();
    if (!at) { scrollTo(list.scrollHeight); return; }
    const view = readable(list);
    if (at.top >= view.top - 1 && at.bottom <= view.bottom) return;
    const fits = at.bottom - at.top <= view.bottom - view.start;
    scrollTo(list.scrollTop + at.top - (fits && line.current.place ? view.start : view.top), true);
  }, [listRef, scrollTo, spot]);

  const onScroll = useCallback(() => {
    const list = listRef.current;
    if (!list || performance.now() < ourScroll.current) return;
    const at = spot();
    const nearEnd = toEnd(list) < AT_END;
    atEnd.current = nearEnd;
    if (!at) { setAway(!nearEnd); return; }
    // At either end of the chat a line can't come any nearer to the middle.
    const view = nearEnd || list.scrollTop < AT_END ? list.getBoundingClientRect() : readable(list);
    setAway(at.bottom <= view.top || at.top >= view.bottom);
  }, [listRef, setAway, spot]);

  // A hand on the wheel, the glass, the scroll bar or the keys: what scrolls now is the person's.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return undefined;
    const touched = () => { ourScroll.current = 0; theirs.current = performance.now(); };
    THEIRS.forEach((name) => list.addEventListener(name, touched, { passive: true }));
    return () => THEIRS.forEach((name) => list.removeEventListener(name, touched));
  }, [listRef]);

  const count = messages.length;
  const before = useRef({ chatId, count });
  useEffect(() => {
    const was = before.current;
    before.current = { chatId, count };
    // A message of their own takes the chat along, also away from an older reply that is still read aloud. The server's
    // id for it, a moment later, doesn't.
    if (chatId !== was.chatId || count > was.count) {
      setAway(Boolean(nowSaying.get()) && readId.current !== newest);
      atEnd.current = true;
    }
    settle();
  }, [messages, chatId, count, newest, settle, setAway]);

  // A drawing or a picture comes later than the text. What the person opened themselves stays where they pressed.
  const filled = count > 0;
  useEffect(() => {
    if (!filled || typeof ResizeObserver === 'undefined') return undefined;
    const grown = new ResizeObserver(() => { if (performance.now() - theirs.current > THEIR_PRESS_MS) settle(); });
    grown.observe(listRef.current.firstElementChild);
    return () => grown.disconnect();
  }, [filled, listRef, settle]);

  const heard = useRef(null);
  useEffect(() => {
    if (voice) {
      if (voice !== heard.current) setAway(false);
      if (voicedId) follow();   // Talk's reply isn't in the list yet: its message takes the chat along
    } else if (heard.current && listRef.current) {
      // Read to its end: the buttons under the reply come into view. Stopped before that: the page stays where it is.
      const rest = toEnd(listRef.current);
      if (!awayRef.current && rest <= listRef.current.clientHeight * 0.4) scrollTo(listRef.current.scrollHeight, true);
      else setAway(rest >= AT_END);
    }
    heard.current = voice;
  }, [voice, voicedId, listRef, follow, scrollTo, setAway]);
  useEffect(() => nowSaying.subscribe(() => { if (nowSaying.get()?.parts.length) follow(); }), [follow]);

  const back = useCallback(() => {
    setAway(false);
    follow();
    listRef.current.focus({ preventScroll: true });
  }, [follow, listRef, setAway]);

  return { away: away && count > 0, voiced: voice !== null, onScroll, settle, back };
}
