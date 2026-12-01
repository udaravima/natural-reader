import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = dirname(fileURLToPath(import.meta.url));
const own = readdirSync(dir)
  .filter((f) => /\.(jsx?|tsx?)$/.test(f) && f !== 'markdown.noInnerHtml.test.js')
  .map((f) => [`markdown/${f}`, join(dir, f)]);
const renderers = ['MarkdownPageRenderer.jsx', 'MarkdownReader.jsx', 'ChatView.jsx']
  .map((f) => [f, join(dir, '..', f)]);

describe('markdown surfaces never inject markup', () => {
  it.each([...own, ...renderers])('%s', (_name, file) => {
    const src = readFileSync(file, 'utf8');
    expect(src).not.toMatch(/dangerouslySetInnerHTML/);
    expect(src).not.toMatch(/\.innerHTML\s*=/);
  });
});
