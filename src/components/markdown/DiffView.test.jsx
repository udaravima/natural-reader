import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import DiffView from './DiffView';
import { classifyDiffLine } from './classifyDiffLine';

describe('classifyDiffLine', () => {
  it.each([
    ['+a', 'add'], ['+++ b/x', 'meta'], ['-a', 'del'], ['--- a/x', 'meta'],
    ['@@ -1 +1 @@', 'hunk'], ['diff --git', 'meta'], ['index 1..2', 'meta'], [' a', 'ctx'], ['', 'ctx'],
  ])('%j is %s', (line, kind) => { expect(classifyDiffLine(line)).toBe(kind); });
});

describe('DiffView', () => {
  it('renders one tagged row per line, keeping the text', () => {
    const code = '@@ -1 +1 @@\n-old\n+new\n same';
    const { container } = render(<DiffView code={code} darkMode={false} />);
    const rows = [...container.querySelectorAll('[data-diff]')];
    expect(rows.map((r) => r.dataset.diff)).toEqual(['hunk', 'del', 'add', 'ctx']);
    expect(rows.map((r) => r.textContent).join('\n')).toBe(code);
  });
  it('wraps rows in a box at least as wide as the widest row', () => {
    const { container } = render(<DiffView code="+a" darkMode={false} />);
    const box = container.querySelector('code');
    expect(box.style.display).toBe('inline-block');
    expect(box.style.minWidth).toBe('100%');
  });
});
