import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { AssistantMarkdown } from './ChatView';

describe('AssistantMarkdown', () => {
  it('keeps the same code-block node while a reply streams', () => {
    const view = (c) => <AssistantMarkdown content={c} darkMode={false} />;
    const { container, rerender } = render(view('```js\nx\n```\n\nPara'));
    const pre = container.querySelector('pre');
    expect(pre).not.toBeNull();
    rerender(view('```js\nx\n```\n\nPara more'));
    expect(container.querySelector('pre')).toBe(pre);
  });
  it('pills inline code only', () => {
    const { container } = render(<AssistantMarkdown content={'Use `a` now.\n\n```js\nx\n```'} darkMode={false} />);
    expect(container.querySelector('p code').className).toContain('rounded');
    expect(container.querySelector('pre code').className).not.toContain('rounded');
  });
});
