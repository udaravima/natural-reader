import { describe, it, expect } from 'vitest';
import { findSaid, wordsOf } from './saidPlace';

const page = (html) => {
  const root = document.createElement('div');
  root.innerHTML = html;
  return [root];
};
const at = (place) => place && place.node.data.slice(place.at, place.at + 12);
const found = (html, said, from) => {
  const place = findSaid(wordsOf(page(html)), said, from);
  return place && [at(place.start), at(place.end)];
};

describe('findSaid', () => {
  it('finds the first and the last word of what is said', () => {
    expect(found('<p>One thing. Then another one.</p>', 'Then another one.')).toEqual(['Then another', 'one.']);
  });
  it('finds a sentence that comes twice in its turn', () => {
    const roots = page('<p>Say it again.</p><p>Say it again.</p>');
    const words = wordsOf(roots);
    const first = findSaid(words, 'Say it again.');
    const second = findSaid(words, 'Say it again.', first.next);
    expect(first.start.node).toBe(roots[0].querySelectorAll('p')[0].firstChild);
    expect(second.start.node).toBe(roots[0].querySelectorAll('p')[1].firstChild);
    expect(findSaid(words, 'Say it again.', second.next)).toBeNull();
  });
  it('reads through bold and links, also in the middle of a word, and keeps blocks apart', () => {
    expect(found('<p>In <b>Sp</b>ring the <a href="#">river</a> rises.</p>', 'In Spring the river rises.')).toEqual(['In ', 'rises.']);
    expect(found('<ul><li>tea</li><li>cup</li></ul>', 'tea cup')).toEqual(['tea', 'cup']);
  });
  it('never looks in code, drawings or buttons', () => {
    expect(found('<pre>Open the door.</pre><figure>Open the door.</figure><button>Open the door.</button><p>Open the door.</p><p>x</p>',
      'Open the door.')).toEqual(['Open the doo', 'door.']);
    expect(found('<pre>Open the door.</pre>', 'Open the door.')).toBeNull();
  });
  it('forgives words the page and the voice write differently', () => {
    expect(found('<p>See notes_v2.txt for the plan we made.</p>', 'See notes underscore v2 dot txt for the plan we made.')[0]).toBe('See notes_v2');
    expect(found('<p>About 50% of all the boats came home early.</p>', 'About 50 percent of all the boats came home early.')[0]).toBe('of all the b');
  });
  it('looks for a few words only close by: elsewhere they are another sentence\'s', () => {
    const far = `<p>Start. ${'word '.repeat(80)}</p><p>No. That is wrong, and here is the reason for it.</p>`;
    expect(found(far, 'No.')).toBeNull();
    expect(found(far, 'No.', 50)).toEqual(['No. That is ', 'No. That is ']);
    expect(found(far, 'That is wrong of the page to say.')).toBeNull();
    expect(found(far, 'That is wrong, and here is the reason for it.')[0]).toBe('That is wron');
  });
  it('follows Sinhala and Tamil', () => {
    expect(found('<p>ආයුබෝවන් සියලු දෙනාට</p><p>வணக்கம் நண்பர்களே இன்று</p>', 'வணக்கம் நண்பர்களே இன்று')).not.toBeNull();
    expect(found('<p>ආයුබෝවන් සියලු දෙනාට</p>', 'ආයුබෝවන් සියලු දෙනාට')).not.toBeNull();
  });
  it('has nothing to find for a part without words', () => {
    expect(found('<p>Hello.</p>', '…')).toBeNull();
  });
});
