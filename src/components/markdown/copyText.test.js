import { describe, it, expect, vi, afterEach } from 'vitest';
import { copyText } from './copyText';

const setClipboard = (value) => Object.defineProperty(navigator, 'clipboard', { value, configurable: true });

const makeCode = (text) => {
  const el = document.createElement('code');
  el.textContent = text;
  document.body.appendChild(el);
  return el;
};

afterEach(() => {
  document.body.replaceChildren();
  window.getSelection().removeAllRanges();
  vi.restoreAllMocks();
});

describe('copyText', () => {
  it('writes the exact text and returns copied', async () => {
    const writeText = vi.fn().mockResolvedValue();
    setClipboard({ writeText });
    const el = makeCode('a\nb');
    expect(await copyText('a\nb', el)).toBe('copied');
    expect(writeText).toHaveBeenCalledWith('a\nb');
  });

  it('selects the visible code when there is no clipboard', async () => {
    setClipboard(undefined);
    const el = makeCode('let x = 1;');
    expect(await copyText('let x = 1;', el)).toBe('manual');
    expect(window.getSelection().toString()).toBe('let x = 1;');
    expect(document.body.children).toHaveLength(1);
  });

  it('selects the visible code when the clipboard refuses', async () => {
    setClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    const el = makeCode('hello');
    expect(await copyText('hello', el)).toBe('manual');
    expect(window.getSelection().toString()).toBe('hello');
    expect(document.body.children).toHaveLength(1);
  });
});
