import { describe, expect, it } from 'vitest';
import { fenceSvg, isSvgBlock, svgAlt } from './svgBlock';

const SVG = '<svg viewBox="0 0 9 9">\n  <g>\n\n    <text>Hi</text>\n  </g>\n</svg>';

describe('which blocks are drawings', () => {
  it.each([
    ['svg', SVG, true],
    ['svg', `<?xml version="1.0"?>\n<!-- a key -->\n${SVG}`, true],
    ['svg', '<path d="M0 0"/>', false],
    ['xml', SVG, true],
    ['html', `<!DOCTYPE svg>\n${SVG}\n`, true],
    ['', SVG, true],
    ['xml', `<svg width="9"><svg width="1"></svg></svg>`, true],
    ['xml', `${SVG}\n${SVG}`, false],
    ['html', `<body>${SVG}</body>`, false],
    ['html', `${SVG}<p>Text</p>`, false],
    ['xml', '<svg viewBox="0 0 9 9"><g>', false],
    ['jsx', SVG, false],
    ['text', SVG, false],
    ['python', 'print("<svg></svg>")', false],
    ['xml', `<?xml version="1.0"?>\n<!DOCTYPE svg>\n<!-- a > b --><!---->\n${SVG}`, true],
    ['xml', `<!-- never closed ${SVG}`, false],
  ])('%s %j: %s', (language, code, want) => expect(isSvgBlock(language, code)).toBe(want));

  // One pattern for everything before the drawing took twice as long with each comment: 30 of them, 9 seconds.
  it('answers at once for a block that starts with many comments', () => {
    const comments = '<!-- a note --> \n'.repeat(30);
    expect(isSvgBlock('html', `${comments}<p>Text</p>`)).toBe(false);
    expect(isSvgBlock('html', comments + SVG)).toBe(true);
  });
});

describe('its name for those who cannot see it', () => {
  it.each([
    ['<svg viewBox="0 0 9 9"><title>A <b>red</b>\n key</title></svg>', 'Drawing: A red key'],
    ['<svg aria-label="Two boats" viewBox="0 0 9 9"/>', 'Drawing: Two boats'],
    [SVG, 'Drawing'],
  ])('%j', (code, want) => expect(svgAlt(code)).toBe(want));
});

describe('an SVG without a fence', () => {
  it('gets one, and what is around it stays', () => {
    expect(fenceSvg(`Here:\n\n${SVG}\n\nDone.`)).toBe(`Here:\n\n\`\`\`svg\n${SVG}\n\`\`\`\n\nDone.`);
    expect(fenceSvg(`Here:\n${SVG} Done.`)).toBe(`Here:\n\`\`\`svg\n${SVG}\n\`\`\`\n Done.`);
  });
  it('gets one to the end while it is still being written', () => {
    expect(fenceSvg('Here:\n\n<svg width="9">\n  <g>\n\n')).toBe('Here:\n\n```svg\n<svg width="9">\n  <g>\n\n\n```');
  });
  it('gets a longer one when it holds the marks itself', () => {
    expect(fenceSvg('<svg width="9"><text>```</text></svg>')).toBe('````svg\n<svg width="9"><text>```</text></svg>\n````');
  });
  it.each([`\`\`\`xml\n${SVG}\n\`\`\``, 'An <svg width="9"> tag draws.', '<svg> is a tag.', '    <svg width="9"></svg>', '- <svg width="9"></svg>', 'No drawing.'])(
    'leaves %j as it is', (text) => expect(fenceSvg(text)).toBe(text));
});
