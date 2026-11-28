// Title/border colour and tinted background per callout type. Titles reach
// WCAG AA (4.5:1) on their background in both themes (calloutPalette.test.js).
export const CALLOUT_PALETTE = {
  light: {
    note: { color: '#0550ae', bg: '#ddf4ff' },
    tip: { color: '#116329', bg: '#dafbe1' },
    important: { color: '#6639ba', bg: '#fbefff' },
    warning: { color: '#7d4e00', bg: '#fff8c5' },
    caution: { color: '#a40e26', bg: '#ffebe9' },
  },
  dark: {
    note: { color: '#58a6ff', bg: '#12233a' },
    tip: { color: '#3fb950', bg: '#12261e' },
    important: { color: '#b08cf7', bg: '#1e1833' },
    warning: { color: '#d29922', bg: '#2d2208' },
    caution: { color: '#ff7b72', bg: '#2d1215' },
  },
};
