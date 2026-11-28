import { describe, it, expect, beforeEach } from 'vitest';
import { render } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import MarkdownPageRenderer from '../MarkdownPageRenderer';
import { makeCodeOverrides } from './codeOverrides';
import { buildMarkdownPage, segmentMarkdown } from '../../utils/segmentation';

const MD = 'Use `npm ci` now.\n\n```js\nlet x = 1;\n```\n';

beforeEach(() => { Element.prototype.scrollIntoView = () => {}; });

const check = (container) => {
  expect(container.querySelector('p code').className).toContain('rounded');
  expect(container.querySelector('pre code').className).not.toContain('rounded');
  expect(container.querySelectorAll('pre')).toHaveLength(1);
};

describe('code overrides', () => {
  for (const surface of ['pdf', 'chat']) {
    it(`${surface}: pill for inline, none for block, one pre`, () => {
      const components = makeCodeOverrides({ surface, darkMode: false });
      const { container } = render(<ReactMarkdown components={components}>{MD}</ReactMarkdown>);
      check(container);
    });
  }
  it('reader: pill for inline, none for block, one pre, block keeps data-block-index', () => {
    const pageData = buildMarkdownPage(segmentMarkdown(MD));
    const { container } = render(
      <MarkdownPageRenderer theme={{ text: '', textMuted: '' }} darkMode={false} pageData={pageData}
        currentSentenceIndex={0} scale={1} effectiveIsMobile={false} />,
    );
    check(container);
    const outer = container.querySelector('pre').closest('[data-block-index]');
    expect(outer).not.toBeNull();
  });
});
