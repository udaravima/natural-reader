import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import MarkdownPageRenderer from '../MarkdownPageRenderer';
import MarkdownReader from '../MarkdownReader';
import { AssistantMarkdown } from '../ChatView';
import { apiFetch } from '../../utils/apiFetch';
import { remarkCallouts } from '../../utils/callouts';
import { buildMarkdownPage, segmentMarkdown } from '../../utils/segmentation';
import Callout from './Callout';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));

const MD = 'Before\n\n> [!WARNING]\n> Mind the gap\n\nAfter';
const theme = { text: '', textMuted: '' };

beforeEach(() => {
  globalThis.IntersectionObserver = class { observe() {} disconnect() {} };
  Element.prototype.scrollIntoView = () => {};
});

const expectWarning = (container) => {
  const box = container.querySelector('[data-callout="warning"]');
  expect(box).not.toBeNull();
  expect(box.textContent).toContain('Warning');
  expect(box.textContent).toContain('Mind the gap');
  expect(container.textContent).not.toContain('[!WARNING]');
  return box;
};

describe('Callout', () => {
  it('draws the title and body', () => {
    render(<Callout type="tip" darkMode={false}>Body</Callout>);
    expect(screen.getByText('Tip')).toBeTruthy();
    expect(screen.getByText('Body')).toBeTruthy();
  });
});

describe('callouts on every surface', () => {
  it('reader page renderer keeps data-block-index and the ring', () => {
    const pageData = buildMarkdownPage(segmentMarkdown(MD));
    const { container } = render(
      <MarkdownPageRenderer theme={theme} darkMode={false} pageData={pageData}
        currentSentenceIndex={1} scale={1} effectiveIsMobile={false} />,
    );
    const box = expectWarning(container);
    expect(box.getAttribute('data-block-index')).not.toBeNull();
    expect(box.className).toContain('ring-1');
  });

  it('PDF Markdown view', async () => {
    apiFetch.mockResolvedValue({ ok: true, text: async () => MD });
    const { container } = render(
      <MarkdownReader theme={theme} darkMode={false} apiHost="" apiPort="" docId="abc"
        currentPage={1} setCurrentPage={() => {}} scale={1} />,
    );
    await screen.findByText('Mind the gap');
    expectWarning(container);
  });

  it('chat reply', () => {
    const { container } = render(<AssistantMarkdown content={MD} darkMode={true} />);
    expectWarning(container);
  });

  it('chat reply with citations', () => {
    const names = [{ docId: 'd1', name: 'Doc' }];
    const { container } = render(<AssistantMarkdown content={MD} darkMode={false} citeNames={names} />);
    expectWarning(container);
  });

  it('a callout whose second line starts with bold keeps the bold text', () => {
    const { container } = render(<AssistantMarkdown content={'> [!WARNING]\n> **Do not** run this'} darkMode={false} />);
    const box = container.querySelector('[data-callout="warning"]');
    expect(box).not.toBeNull();
    expect(box.querySelector('strong').textContent).toBe('Do not');
    expect(container.textContent).not.toContain('[!WARNING]');
  });

  it('a plain quote stays a quote', () => {
    const { container } = render(
      <ReactMarkdown remarkPlugins={[remarkGfm, remarkCallouts]}>{'> just a quote'}</ReactMarkdown>,
    );
    expect(container.querySelector('[data-callout]')).toBeNull();
    expect(container.querySelector('blockquote')).not.toBeNull();
  });
});
