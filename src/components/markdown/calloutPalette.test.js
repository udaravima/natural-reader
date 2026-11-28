import { describe, it, expect } from 'vitest';
import { CALLOUT_PALETTE } from './calloutPalette';

const lum = (hex) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
};
const ratio = (a, b) => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('callout palette contrast', () => {
  for (const theme of ['light', 'dark']) {
    for (const [type, { color, bg }] of Object.entries(CALLOUT_PALETTE[theme])) {
      it(`${theme} ${type} title reaches 4.5:1 on its tint`, () => {
        expect(ratio(color, bg)).toBeGreaterThanOrEqual(4.5);
      });
    }
  }
});
