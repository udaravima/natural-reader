import { describe, it, expect } from 'vitest';
import { codeInfo } from './codeInfo';

const pre = (className, text, meta) => ({
  type: 'element', tagName: 'pre', properties: {},
  children: [{
    type: 'element', tagName: 'code',
    properties: className ? { className } : {},
    data: meta ? { meta } : undefined,
    children: [{ type: 'text', value: text }],
  }],
});

describe('codeInfo', () => {
  it('lowercases the language', () => {
    expect(codeInfo(pre(['language-Mermaid'], 'x')).language).toBe('mermaid');
  });
  it('ignores the info-string meta', () => {
    expect(codeInfo(pre(['language-mermaid'], 'x', 'title="x"')).language).toBe('mermaid');
  });
  it('has no language without a class', () => {
    expect(codeInfo(pre(null, 'x')).language).toBe('');
  });
  it('normalises line endings and drops one trailing newline', () => {
    expect(codeInfo(pre(null, 'a\r\nb\n')).code).toBe('a\nb');
  });
  it('copes with a missing node', () => {
    expect(codeInfo(undefined)).toEqual({ language: '', code: '' });
  });
});
