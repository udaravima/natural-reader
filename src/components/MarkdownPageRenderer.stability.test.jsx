import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, waitFor } from '@testing-library/react';

vi.mock('../utils/mermaidRenderer', () => ({
  renderDiagram: vi.fn(() => Promise.resolve({ svg: '<svg/>', width: 10, height: 10 })),
  getLabelMode: vi.fn(() => false),
  subscribeLabelMode: vi.fn(() => () => {}),
  whenLabelModeKnown: vi.fn(() => Promise.resolve(false)),
}));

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

describe('MarkdownPageRenderer diagrams', () => {
  const diagramPage = buildMarkdownPage(segmentMarkdown('Para one.\n\n```mermaid\nflowchart TD\nA-->B\n```\n\nPara two.'));
  const diagramView = (i) => (
    <MarkdownPageRenderer
      theme={theme} darkMode={false} pageData={diagramPage}
      currentSentenceIndex={i} scale={1} effectiveIsMobile={false}
    />
  );

  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => 'blob:test/1');
    URL.revokeObjectURL = vi.fn();
  });

  it('keeps the same diagram image when read-aloud moves to the next sentence', async () => {
    const { container, rerender } = render(diagramView(0));
    const img = await waitFor(() => {
      const el = container.querySelector('img');
      expect(el).not.toBeNull();
      return el;
    });
    rerender(diagramView(diagramPage.paragraphMap.indexOf(2)));
    expect(container.querySelector('img')).toBe(img);
  });

  it('puts the read-aloud ring on the diagram\'s outer element while it is announced', async () => {
    const at = diagramPage.paragraphMap.indexOf(1);
    expect(at).toBeGreaterThanOrEqual(0);
    const { container } = render(diagramView(at));
    await waitFor(() => expect(container.querySelector('img')).not.toBeNull());
    const outer = container.querySelector('[data-block-index="1"]');
    expect(outer.className).toContain('ring-1');
    expect(outer.contains(container.querySelector('img'))).toBe(true);
    expect(container.querySelector('[data-block-index="0"]').className).not.toContain('ring-1');
  });

  it('puts the ring on a normal code block while it is announced', () => {
    const at = pageData.paragraphMap.indexOf(1);
    const { container, rerender } = render(view(at));
    const outer = container.querySelector('[data-block-index="1"]');
    expect(outer.querySelector('pre')).not.toBeNull();
    expect(outer.className).toContain('ring-1');
    rerender(view(0));
    expect(container.querySelector('[data-block-index="1"]').className).not.toContain('ring-1');
  });
});
