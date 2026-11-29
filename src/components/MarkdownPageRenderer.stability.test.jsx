import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import MarkdownPageRenderer from './MarkdownPageRenderer';
import { buildMarkdownPage, segmentMarkdown } from '../utils/segmentation';

const theme = { text: '', textMuted: '' };
const pageData = buildMarkdownPage(segmentMarkdown('Para one.\n\n```js\nx\n```\n\nPara two.'));
const view = (i) => (
  <MarkdownPageRenderer
    theme={theme} darkMode={false} pageData={pageData}
    currentSentenceIndex={i} scale={1} effectiveIsMobile={false}
  />
);

beforeEach(() => {
  Element.prototype.scrollIntoView = () => {};
});

describe('MarkdownPageRenderer stability', () => {
  it('keeps the same code-block node when read-aloud moves to the next sentence', () => {
    const { container, rerender } = render(view(0));
    const captured = container.querySelector('pre');
    expect(captured).not.toBeNull();
    rerender(view(1));
    expect(container.querySelector('pre')).toBe(captured);
  });

  it('moves the highlight with the sentence', () => {
    const { container, rerender } = render(view(0));
    const block = (n) => container.querySelector(`[data-block-index="${n}"]`);
    expect(block(0).className).toContain('ring-1');
    expect(block(2).className).not.toContain('ring-1');
    // The code block between the paragraphs is spoken too ("A code block, 1 line."), so look the second
    // paragraph's sentence up instead of assuming its index.
    rerender(view(pageData.paragraphMap.indexOf(2)));
    expect(block(0).className).not.toContain('ring-1');
    expect(block(2).className).toContain('ring-1');
  });
});
