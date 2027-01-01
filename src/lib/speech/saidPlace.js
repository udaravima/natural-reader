const WORD = /[\p{L}\p{N}]+/gu;
// The voice's own words for the marks in a file name (markdownToSpeech.js): the page shows "." and "_".
const SPOKEN_MARKS = new Set(['dot', 'underscore']);
const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote';
const NOT_SAID = 'pre,figure,button,[aria-hidden="true"]';
const ENOUGH = 7;    // words that are only found where they are said
const FEW = 3;       // else this many, from its first words on: the page and the voice may differ in one of them
const NEAR = 60;     // words: how far ahead fewer than ENOUGH are looked for, as they can come up anywhere

/** Every word of the reply shown in `roots`, in order: { word, node, at }. Code, drawings and buttons are never said. */
export function wordsOf(roots) {
  const words = [];
  for (const root of roots) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let block = null;
    let glue = false;   // the last text ended in the middle of a word: "**Sp**ring" is one word in two texts
    while (walker.nextNode()) {
      const node = walker.currentNode;
      const parent = node.parentElement;
      if (parent.closest(NOT_SAID)) { glue = false; continue; }
      const home = parent.closest(BLOCK);
      if (home !== block) glue = false;
      block = home;
      for (const m of node.data.matchAll(WORD)) {
        const word = m[0].toLowerCase();
        if (glue && m.index === 0) words.at(-1).word += word;
        else words.push({ word, node, at: m.index });
      }
      if (node.data) glue = /[\p{L}\p{N}]$/u.test(node.data);
    }
  }
  return words.filter(({ word }) => !SPOKEN_MARKS.has(word));
}

/**
 * Where `text`, a part the voice is saying, is among the `words` on the page: { start, end, index, next }, or null.
 * `start` and `end` are the places ({ node, at }) of its first and last words, `index` that of the first. It is looked
 * for from `from`, the `next` of the part before, and never behind it, so a sentence that comes twice is found in its
 * turn.
 */
export function findSaid(words, text, from = 0) {
  const said = [...text.toLowerCase().matchAll(WORD)].map((m) => m[0]).filter((word) => !SPOKEN_MARKS.has(word));
  if (!said.length) return null;
  const lookFor = (skip, count) => {
    const some = said.slice(skip, skip + count);
    const last = Math.min(words.length - some.length, some.length < ENOUGH ? from + NEAR : Infinity);
    for (let i = from; i <= last; i += 1) {
      if (some.every((word, k) => words[i + k].word === word)) return i;
    }
    return -1;
  };
  let index = lookFor(0, ENOUGH);
  for (let skip = 0; index < 0 && skip <= Math.min(ENOUGH, said.length - FEW); skip += 1) index = lookFor(skip, FEW);
  if (index < 0) return null;
  // Not quite its length: the voice may need more words than the page for the same thing.
  const next = index + Math.max(1, Math.floor(said.length * 0.6));
  return { start: words[index], end: words[Math.min(index + said.length, words.length) - 1], index, next };
}
