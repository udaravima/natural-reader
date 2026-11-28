import { describe, it, expect } from 'vitest';
import { PALETTE } from './codePalette';

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
const TOKENS = ['text', 'keyword', 'string', 'comment', 'number', 'title', 'type', 'variable', 'meta', 'hunk'];

describe('code palette contrast', () => {
  for (const theme of ['light', 'dark']) {
    for (const key of TOKENS) {
      it(`${theme} ${key} reaches 4.5:1 on the background`, () => {
        expect(ratio(PALETTE[theme][key], PALETTE[theme].background)).toBeGreaterThanOrEqual(4.5);
      });
    }
    it(`${theme} text stays readable on add/del rows`, () => {
      for (const bg of ['addBg', 'delBg']) {
        for (const key of ['text']) {
          expect(ratio(PALETTE[theme][key], PALETTE[theme][bg])).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }
});
