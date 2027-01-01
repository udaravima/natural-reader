import { describe, it, expect } from 'vitest';
import { createReplyCutter, replyTexts, speechPieces, sentencePieces } from './pieces';
import { markdownToSpeech } from '../../utils/markdownToSpeech';

const LIST = 'What to do:\n\n- **Clean** the lens\n- Oil the hinges\n- Count the lamps\n\nThen the round begins again.';

describe('replyTexts: a whole reply, as the chat reads it', () => {
  it('ordinary sentences go one by one, as written', () => {
    expect(replyTexts('The keeper climbs the stairs. **Outside**, the wind turns.\n\nSupper is soup.'))
      .toEqual(['The keeper climbs the stairs.', 'Outside, the wind turns.', 'Supper is soup.']);
  });

  it('a list goes item by item, and what follows it is not part of its last item', () => {
    expect(replyTexts(LIST)).toEqual(
      ['What to do:', 'Clean the lens.', 'Oil the hinges.', 'Count the lamps.', 'Then the round begins again.']);
  });

  it('a numbered list goes item by item, without its numbers as sentences of their own', () => {
    expect(replyTexts('1. Open the gate\n2. Light the lamp.\n10. Go home')).toEqual(
      ['Open the gate.', 'Light the lamp.', 'Go home.']);
  });

  it('a table goes row by row, and the line that draws it is left out', () => {
    const rows = replyTexts('| Day | Tide |\n|---|---|\n| Monday | High |\n| Tuesday | Low |');
    expect(rows).toHaveLength(3);
    expect(rows[1]).toContain('Monday');
    expect(rows[2]).toContain('Tuesday');
  });

  it('short sentences and bare numbers are said', () => {
    expect(replyTexts('No. The gate stays shut.')).toEqual(['No.', 'The gate stays shut.']);
    expect(replyTexts('What is 6 times 7? 42.')).toEqual(['What is 6 times 7?', '42.']);
  });

  it('what has nothing to say is left out', () => {
    expect(replyTexts('---\n\n🎉🎉🎉🎉🎉\n\nAfter it.').join(' ')).toMatch(/After it\.$/);
    expect(replyTexts('---')).toEqual([]);
    expect(replyTexts('')).toEqual([]);
  });

  it('lines wrapped in the middle of a sentence stay together', () => {
    expect(replyTexts('The keeper climbs\nthe stairs before\ndusk.')).toEqual(['The keeper climbs the stairs before dusk.']);
  });

  it('a list inside code is code: never read', () => {
    expect(replyTexts('Try this:\n\n```yaml\n- one\n- two\n\n- three\n```\n\nThen wait.').join(' ')).not.toMatch(/one|two|three/);
  });
});

describe('long text is cut where a voice would breathe', () => {
  const clause = 'the keeper climbs the winding stairs and checks the lamp';

  it('at a comma, into pieces of a size, and nothing is lost', () => {
    const long = `${Array(9).fill(clause).join(', ')}.`;
    const texts = replyTexts(long);
    expect(texts.length).toBeGreaterThan(1);
    texts.forEach((t) => expect(t.length).toBeLessThanOrEqual(250));
    texts.slice(0, -1).forEach((t) => expect(t).toMatch(/,$/));
    expect(texts.join(' ')).toBe(long);
    expect(Math.min(...texts.map((t) => t.length))).toBeGreaterThan(100);
  });

  it('at a space when there is no comma, and anywhere when there is no space', () => {
    const words = `${Array(12).fill(clause).join(' ')}.`;
    expect(replyTexts(words).join(' ')).toBe(words);
    const run = '好'.repeat(600);
    expect(replyTexts(run).join('')).toBe(run);
    const faces = `a${'😀b'.repeat(300)}`;
    replyTexts(faces).forEach((t) => expect(t.isWellFormed?.() ?? true).toBe(true));
    expect(replyTexts(faces).join('')).toBe(faces);
  });

  it('a sentence of an ordinary length is never cut', () => {
    const sentence = `${Array(4).fill(clause).join(', ')}.`;
    expect(sentence.length).toBeLessThan(250);
    expect(replyTexts(sentence)).toEqual([sentence]);
  });
});

describe('speechPieces: one sentence of Talk, with where each piece ends in the reply as written', () => {
  it('an ordinary sentence is one piece, exactly as Talk says it today', () => {
    for (const raw of ['How are **you**?', 'See `x` (Guide.md, page 7).', 'One line\nand its second line.', '\n\n## Tides']) {
      expect(speechPieces(raw, 10)).toEqual([{ text: markdownToSpeech(raw).trim(), end: 10 + raw.length }]);
    }
  });

  it('each item of a list ends where it ends, so an interruption keeps the items already heard', () => {
    const raw = 'To do:\n- Clean the **lens**\n- Oil the hinges';
    const pieces = speechPieces(raw, 100);
    expect(pieces.map((p) => p.text)).toEqual(['To do:', 'Clean the lens.', 'Oil the hinges.']);
    expect(pieces.map((p) => raw.slice(0, p.end - 100).trimEnd())).toEqual(
      ['To do:', 'To do:\n- Clean the **lens**', raw]);
  });

  it('a long sentence counts as heard once more than half of it was said, as it always did', () => {
    const raw = `${Array(9).fill('the keeper climbs the winding stairs and checks the lamp').join(', ')}.`;
    const ends = speechPieces(raw, 40).map((p) => p.end);
    expect(ends[0]).toBe(40);
    expect(ends.at(-1)).toBe(40 + raw.length);
    expect([...ends].sort((a, b) => a - b)).toEqual(ends);
  });
});

describe('createReplyCutter: a reply read while it is written', () => {
  const stream = (reply, size) => {
    const cutter = createReplyCutter();
    const out = [];
    for (let i = 0; i < reply.length; i += size) out.push(...cutter.feed(reply.slice(i, i + size)));
    return [...out, ...cutter.flush()];
  };

  it.each([1, 3, 7, 1000])('says the same, however the reply arrives (%i characters at a time)', (size) => {
    const reply = `No. ${LIST}\n\n1. Open the gate\n2. Shut it. Wait a while\n3. Go home\n\nWhat is 6 times 7? 42. That's all.`;
    expect(stream(reply, size)).toEqual(['No.', 'What to do:', 'Clean the lens.', 'Oil the hinges.', 'Count the lamps.',
      'Then the round begins again.', 'Open the gate.', 'Shut it.', 'Wait a while', 'Go home.', 'What is 6 times 7?', '42.', "That's all."]);
  });

  it.each([1, 5, 1000])('never reads code, even with full stops and lists in it (%i at a time)', (size) => {
    const said = stream('Run this. \n\n```sh\n# Stop. Look.\n- one\n\n- two\n```\n\nThen wait.', size).join(' ');
    expect(said).toMatch(/^Run this\..*Then wait\.$/);
    expect(said).not.toMatch(/Stop|Look|one|two/);
  });

  it('a list item goes as soon as the next one begins', () => {
    const cutter = createReplyCutter();
    expect(cutter.feed('- Clean the lens\n')).toEqual([]);
    expect(cutter.feed('- Oil')).toEqual(['Clean the lens.']);
  });

  it('a stray code mark loses nothing', () => {
    expect(stream('Before. ``` Odd. After.', 4).join(' ')).toMatch(/Before\..*Odd\..*After\./);
  });

  it('clear forgets what was waiting', () => {
    const cutter = createReplyCutter();
    cutter.feed('Half a sent');
    cutter.clear();
    expect(cutter.feed('New one. ')).toEqual(['New one.']);
    expect(cutter.flush()).toEqual([]);
  });
});

describe('a sentence of the Reader', () => {
  it('is read whole up to 400 characters, exactly as it stands', () => {
    for (const text of ['Short one.', `  Two  spaces, ${'a word, '.repeat(48)}`.slice(0, 400)]) expect(sentencePieces(text)).toEqual([text]);
  });
  it('comes in pieces of at most 250 when it is longer, with every word in its place', () => {
    for (const text of [`${'one two, three; '.repeat(60)}end.`, 'word '.repeat(300).trim(), 'x'.repeat(1700), '\u6f22'.repeat(900)]) {
      const pieces = sentencePieces(text);
      expect(pieces.length).toBeGreaterThan(1);
      expect(Math.max(...pieces.map((piece) => piece.length))).toBeLessThanOrEqual(251);
      expect(pieces.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
    }
  });
  it('has no piece when it says nothing', () => {
    for (const text of ['', '______', '. . . . .', `${'- '.repeat(400)}`]) expect(sentencePieces(text)).toEqual([]);
  });
});
