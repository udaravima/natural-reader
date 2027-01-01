import { markdownToSpeech } from '../../utils/markdownToSpeech';
import { createCodeHider, hideCode as hideBlocks } from '../../utils/codeHider';

/**
 * Cuts a reply into pieces the voice makes quickly, for the chat's read-aloud and Talk. The server makes one piece at
 * a time, and a piece takes about 11 ms a character on a CPU: a long list without full stops was one piece, took
 * longer than the browser waits (Settings → Voice & reading → Request timeout) and was never heard.
 *
 * A list item or a table row is a piece of its own, and a longer text is cut at a comma. Anything else is said exactly
 * as it was before. Phone calls cut their own (server/phone/sentences.py). The Reader's sentences come from
 * src/utils/segmentation.js, and citations and highlights count them, so a long one stays one sentence there and only
 * its sound comes in pieces (`sentencePieces`).
 */
const MAX_CHARS = 250;   // about 3 s to make, and 15 s of sound
const WHOLE_CHARS = 400; // the Reader's: a document's sentence up to here sounds best in one breath, and takes 4 s to make
const MIN_CHARS = 40;    // a few words cut off at a comma sound clipped

const FENCE = /```[\s\S]*?```/g;
const ITEM = /^[ \t>]*(?:(?:[-*+•]|\d{1,9}[.)])[ \t]+\S|\|)/;
const ROW = /^[ \t>]*\|/;
const LIST_NUMBER = /^[ \t>]*\d{1,9}\.$/;
const SENTENCE_END = /(?<=[.!?])\s+/g;
const CLAUSE_END = /[,;:]\s+|\s[–—]\s+|[、。，；：！？]/g;
const SPACE = /\s+/g;
const PUNCTUATED = /[.!?:;,…。！？]["'”’)\]]*$/;
const SAYS_SOMETHING = /[\p{L}\p{N}]/u;

// Code is never read, so nothing in it is a list or the end of a sentence. Same length: positions stay true.
const hideCode = (raw) => hideBlocks(raw).replace(FENCE, (code) => ' '.repeat(code.length));

/** Where each block starts: a list item, a table row, and what follows a list after an empty line. */
function blocksOf(raw, inList = false) {
  const blocks = [];
  let afterGap = false;
  let at = 0;
  for (const line of raw.split('\n')) {
    const item = ITEM.test(line);
    const blank = !line.trim();
    const leavesList = inList && afterGap && !blank && !item;
    if (item || leavesList || at === 0) blocks.push({ start: at, item, row: ROW.test(line) });
    if (item) inList = true;
    else if (leavesList) inList = false;
    afterGap = blank;
    at += line.length + 1;
  }
  return blocks;
}

/** The end of the match nearest to `target`, inside the first MAX_CHARS characters, or null. */
function cutNear(text, rule, target) {
  const ends = [...text.slice(0, MAX_CHARS).matchAll(rule)].map((m) => m.index + m[0].length)
    .filter((end) => end >= MIN_CHARS);
  return ends.length ? ends.reduce((a, b) => (Math.abs(b - target) < Math.abs(a - target) ? b : a)) : null;
}

function cutLong(text) {
  if (text.length <= MAX_CHARS) return [text];
  const target = Math.floor(text.length / Math.ceil(text.length / MAX_CHARS));   // even pieces, not a crumb at the end
  const anywhere = /[\uDC00-\uDFFF]/.test(text[target]) ? target + 1 : target;    // never between the halves of an emoji
  const at = cutNear(text, CLAUSE_END, target) ?? cutNear(text, SPACE, target) ?? anywhere;
  return [text.slice(0, at).trim(), ...cutLong(text.slice(at).trim())];
}

const sayable = (text) => SAYS_SOMETHING.test(text);

function saidOf(raw, { item, row }) {
  const text = markdownToSpeech(raw).trim();
  return item && !row && sayable(text) && !PUNCTUATED.test(text) ? `${text}.` : text;
}

/**
 * The pieces of one sentence of Talk, as `{ text, end }`. `raw` is the sentence as written and `start` where it begins
 * in the reply. `end` says how much of the reply was heard once the piece was: an interruption cuts the saved reply
 * there, so it is never past what was said. A sentence cut at its commas counts as heard past its half, as a whole one
 * does (spokenReply.js).
 */
export function speechPieces(raw, start = 0) {
  const blocks = blocksOf(hideCode(raw));
  let heard = start;
  return blocks.flatMap((block, i) => {
    const stop = blocks[i + 1]?.start ?? raw.length;
    const before = heard;
    heard = start + stop;
    const texts = cutLong(saidOf(raw.slice(block.start, stop), block)).filter(sayable);
    const half = texts.join('').length / 2;
    let said = 0;
    return texts.map((text) => {
      said += text.length;
      return { text, end: said > half ? start + stop : before };
    });
  });
}

/** One sentence of the Reader in the pieces it is read in: itself, unless it is long. None when it has nothing to say. */
export function sentencePieces(sentence) {
  const pieces = sentence.length <= WHOLE_CHARS ? [sentence] : cutLong(sentence.replace(/\s+/g, ' ').trim());
  return pieces.filter(sayable);
}

/** What the chat says of a reply, or of a part of it: its sentences, list items and rows, in pieces. */
export function replyTexts(reply) {
  const raw = hideCode(reply);
  const blocks = blocksOf(raw);
  return blocks.flatMap((block, i) => saidOf(raw.slice(block.start, blocks[i + 1]?.start), block)
    .replace(/\s+/g, ' ')
    .split(SENTENCE_END)
    .flatMap(cutLong)
    .filter(sayable));
}

/**
 * The same for a reply that is still being written: `feed` takes what arrived and gives the texts that are complete,
 * `flush` the rest.
 */
export function createReplyCutter() {
  const hider = createCodeHider();
  let buffer = '';
  let midLine = false;   // the buffer starts in the middle of a line: "42. " there is a number, not a list's
  let inList = false;

  const nextCut = () => {
    const hidden = hideCode(buffer);
    const code = hidden.indexOf('```');   // ``` inside a line: wait for the marks that end it
    const text = code < 0 ? hidden : hidden.slice(0, code);
    const [first, second] = blocksOf(text, inList);
    for (const m of text.matchAll(SENTENCE_END)) {
      const lineStart = text.lastIndexOf('\n', m.index - 1) + 1;
      if (LIST_NUMBER.test(text.slice(lineStart, m.index)) && !(midLine && lineStart === 0)) continue;
      if (second && second.start <= m.index) break;
      const next = m.index + m[0].length;
      return { end: m.index, next, midLine: !buffer.slice(m.index, next).includes('\n'), inList: inList || first.item };
    }
    return second ? { end: second.start, next: second.start, midLine: false, inList: second.item } : null;
  };

  const clear = () => { hider.flush(); buffer = ''; midLine = false; inList = false; };

  return {
    feed(delta) {
      buffer = (buffer + hider.feed(delta)).replace(/ {2,}$/, ' ');   // a long block of code leaves only spaces
      const texts = [];
      for (let cut = nextCut(); cut; cut = nextCut()) {
        texts.push(...replyTexts(buffer.slice(0, cut.end)));
        buffer = buffer.slice(cut.next);
        ({ midLine, inList } = cut);
      }
      return texts;
    },
    flush() {
      const texts = replyTexts(buffer + hider.flush());
      clear();
      return texts;
    },
    clear,
  };
}
