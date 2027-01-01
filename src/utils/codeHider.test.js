import { describe, expect, it } from 'vitest';
import { createCodeHider, hideCode } from './codeHider';

const SVG = '<svg viewBox="0 0 9 9">\n  <g>\n\n    <text>Hi. There.</text>\n  </g>\n</svg>';
const stream = (text, size) => {
  const hider = createCodeHider();
  let out = '';
  for (let i = 0; i < text.length; i += size) out += hider.feed(text.slice(i, i + size));
  return out + hider.flush();
};
const words = (text) => text.replace(/\s+/g, ' ').trim();

describe('what no voice reads', () => {
  it.each([
    ['a fenced block', 'Run it.\n\n```sh\nls. pwd.\n\ncd\n```\n\nDone.', 'Run it. Done.'],
    ['a fence with more marks round another', 'So:\n````md\n```js\nx\n```\n````\nDone.', 'So: Done.'],
    ['a block inside a list', '- One\n- ```js\n  a. b.\n  ```\n- Two', '- One - - Two'],
    ['a block the reply never closed', 'Look:\n\n```py\nimport os\n\nprint(1)', 'Look:'],
    ['a block with Windows line ends', 'Run it.\r\n\r\n```sh\r\nls. pwd.\r\n```\r\nDone.', 'Run it. Done.'],
    ['an SVG with a letter that grows in lower case', 'Here:\n<svg width="1"><text>\u0130\u0130\u0130</text></svg>Done.', 'Here: Done.'],
    ['an SVG in a fence', `Here:\n\n\`\`\`svg\n${SVG}\n\`\`\`\n\nDone.`, 'Here: Done.'],
    ['an SVG without one', `Here:\n\n${SVG}\n\nDone.`, 'Here: Done.'],
    ['an SVG in capitals, its attributes on the next line', 'Here:\n<SVG\n  viewBox="0 0 1 1"></SVG> Done.', 'Here: Done.'],
    ['an SVG the reply never closed', 'Here:\n\n<svg width="9">\n  <g>\n\n    <text>Hi.', 'Here:'],
  ])('%s, whatever the size of the pieces it arrives in', (_, text, want) => {
    for (const size of [1, 2, 3, 7, 1000]) {
      const out = stream(text, size);
      expect(words(out)).toBe(want);
      expect(out).toHaveLength(text.length);   // positions stay true: an interruption cuts the saved reply by them
    }
  });

  it.each([
    'Put the ``` marks round it. Then save.',
    'The <svg width="9"> tag. It draws.',
    '<svg> is a tag. It draws.',
    'Is 3 < 4? Yes.\n<s>Old.</s> New.',
    '```js foo``` is one line. Next.',
    '2027\n- one\n1. two\n> three\n',
    '',
  ])('leaves %j as it is', (text) => {
    for (const size of [1, 4, 1000]) expect(stream(text, size)).toBe(text);
  });

  it('lets a text go at once, and waits only where a line may open code', () => {
    const hider = createCodeHider();
    expect(hider.feed('Hello there. How')).toBe('Hello there. How');
    expect(hider.feed(' are you?\n``')).toBe(' are you?\n');
    expect(hider.feed('two marks`` here')).toBe('``two marks`` here');
  });

  it('ends a sentence where the code starts', () => {
    expect(hideCode('Look at this:\n```\nx\n```\nGood')).toMatch(/^Look at this:\n\n\n +\nGood$/);
  });

  it('tells where each block is', () => {
    const found = [];
    const text = `A\n\n  ${SVG} B\n\`\`\`js\nx\n\`\`\`\n<svg width="1">`;
    const hider = createCodeHider((block) => found.push({ ...block, text: text.slice(block.start, block.end) }));
    hider.feed(text);
    hider.flush();
    expect(found.map(({ svg, indent, text: t }) => [svg, indent, t])).toEqual([
      [true, '  ', SVG], [false, '', '```js\nx\n```'], [true, '', '<svg width="1">'],
    ]);
  });

  it('keeps its place in a long block instead of reading it again for every piece', () => {
    const hider = createCodeHider();
    hider.feed('```\n');
    const start = performance.now();
    for (let i = 0; i < 60_000; i += 1) hider.feed('const a = 1;\n');
    expect(performance.now() - start).toBeLessThan(2000);
  });
});
