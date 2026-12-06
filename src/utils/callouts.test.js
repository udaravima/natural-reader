import { describe, it, expect } from 'vitest';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import { detectCallout, remarkCallouts, CALLOUT_TITLES } from './callouts';

const parse = (md) => unified().use(remarkParse).use(remarkGfm).parse(md);
const run = (md) => {
  const proc = unified().use(remarkParse).use(remarkGfm).use(remarkCallouts);
  return proc.runSync(proc.parse(md));
};
const firstQuote = (tree) => tree.children.find((n) => n.type === 'blockquote');

describe('detectCallout', () => {
  for (const [word, type] of [['NOTE', 'note'], ['TIP', 'tip'], ['IMPORTANT', 'important'], ['WARNING', 'warning'], ['CAUTION', 'caution']]) {
    it(`finds [!${word}]`, () => {
      expect(detectCallout(firstQuote(parse(`> [!${word}]\n> body`)))).toEqual({ type, title: CALLOUT_TITLES[type] });
    });
  }
  it('accepts lower case', () => {
    expect(detectCallout(firstQuote(parse('> [!note]\n> body')))).toEqual({ type: 'note', title: 'Note' });
  });
  it('accepts a marker with nothing after it', () => {
    expect(detectCallout(firstQuote(parse('> [!TIP]')))?.type).toBe('tip');
  });
  for (const [label, line] of [['bold', '**Bold** text'], ['code', '`code` x'], ['link', '[link](x) y']]) {
    it(`accepts ${label} starting the next line`, () => {
      expect(detectCallout(firstQuote(parse(`> [!NOTE]\n> ${line}`)))?.type).toBe('note');
    });
  }
  it('ignores inline markup after the marker on the same line', () => {
    expect(detectCallout(firstQuote(parse('> [!NOTE] **Bold** text')))).toBeNull();
  });
  it('ignores text after the marker on the same line', () => {
    expect(detectCallout(firstQuote(parse('> [!NOTE] text')))).toBeNull();
  });
  it('ignores an unknown word', () => {
    expect(detectCallout(firstQuote(parse('> [!FOO]\n> body')))).toBeNull();
  });
  it('ignores a plain quote and non-quotes', () => {
    expect(detectCallout(firstQuote(parse('> hello')))).toBeNull();
    expect(detectCallout(parse('hello').children[0])).toBeNull();
    expect(detectCallout(null)).toBeNull();
  });
});

describe('remarkCallouts', () => {
  it('marks the quote and strips the marker', () => {
    const q = firstQuote(run('> [!WARNING]\n> Careful now'));
    expect(q.data.hProperties.dataCallout).toBe('warning');
    expect(q.children[0].children[0].value).toBe('Careful now');
  });
  it('leaves the quote\'s position alone', () => {
    const before = firstQuote(parse('Intro\n\n> [!NOTE]\n> hi')).position.start.offset;
    const after = firstQuote(run('Intro\n\n> [!NOTE]\n> hi')).position.start.offset;
    expect(after).toBe(before);
  });
  it('does not mark a quote inside a list item', () => {
    const tree = run('- item\n\n  > [!NOTE]\n  > hi');
    const inner = tree.children[0].children[0].children.find((n) => n.type === 'blockquote');
    expect(inner).toBeDefined();
    expect(inner.data?.hProperties).toBeUndefined();
    expect(inner.children[0].children[0].value).toContain('[!NOTE]');
  });
  it('drops the empty paragraph when only the marker was there', () => {
    const q = firstQuote(run('> [!TIP]\n>\n> second paragraph'));
    expect(q.children).toHaveLength(1);
    expect(q.children[0].children[0].value).toBe('second paragraph');
  });
  it('drops the leftover hard break after a marker', () => {
    const q = firstQuote(run('> [!NOTE]  \n> body'));
    expect(q.data.hProperties.dataCallout).toBe('note');
    expect(q.children[0].children.map((c) => c.type)).toEqual(['text']);
  });
  it('strips the marker and keeps bold, code and link content', () => {
    for (const [line, type] of [['**Bold** text', 'strong'], ['`code` x', 'inlineCode'], ['[link](x) y', 'link']]) {
      const q = firstQuote(run(`> [!NOTE]\n> ${line}`));
      expect(q.data.hProperties.dataCallout).toBe('note');
      expect(q.children[0].children[0].type).toBe(type);
    }
  });
  it('leaves non-callout quotes untouched', () => {
    const q = firstQuote(run('> [!NOTE] inline'));
    expect(q.data?.hProperties).toBeUndefined();
  });
});
