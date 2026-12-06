import { describe, it, expect, beforeAll } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { loadHighlighter, highlightToElements, displayName } from './highlight';
import CodeBlock from './CodeBlock';

beforeAll(async () => { await loadHighlighter(); });

describe('highlightToElements', () => {
  it('wraps keywords in hljs classes', () => {
    const { container } = render(<code>{highlightToElements('const a = 1', 'js')}</code>);
    expect(container.querySelector('.hljs-keyword')?.textContent).toBe('const');
  });
  it('accepts the aliases from the brief', () => {
    for (const l of ['sh', 'py', 'tsx', 'yml', 'html', 'md', 'toml', 'cs', 'txt']) {
      expect(highlightToElements('x', l), l).not.toBeNull();
    }
  });
  it('returns null for an unknown language', () => {
    expect(highlightToElements('x', 'foo')).toBeNull();
  });
  it('returns null above 100,000 characters', () => {
    expect(highlightToElements('a'.repeat(100_001), 'js')).toBeNull();
  });
  it('loadHighlighter runs once', () => {
    expect(loadHighlighter()).toBe(loadHighlighter());
  });
});

describe('displayName', () => {
  it('maps known names and capitalises unknown ones', () => {
    expect(displayName('py')).toBe('Python');
    expect(displayName('foo')).toBe('Foo');
  });
});

describe('CodeBlock colouring', () => {
  it('shows an unknown language as plain text with its label', () => {
    const { container } = render(<CodeBlock language="foo" code="hello" darkMode={false} surface="chat" />);
    expect(screen.getByText('Foo')).toBeTruthy();
    expect(container.querySelector('code').textContent).toBe('hello');
    expect(container.querySelector('[class*="hljs"]')).toBeNull();
  });
  it('colours a known language', async () => {
    const { container } = render(<CodeBlock language="js" code="const a = 1" darkMode surface="reader" />);
    await waitFor(() => expect(container.querySelector('.hljs-keyword')).toBeTruthy());
  });
  it('routes diff to tagged rows', () => {
    const { container } = render(<CodeBlock language="diff" code={'+a\n-b'} darkMode={false} surface="reader" />);
    expect(container.querySelector('[data-diff="add"]').textContent).toBe('+a');
    expect(container.querySelector('[data-diff="del"]').textContent).toBe('-b');
  });
});
