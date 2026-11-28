// Token colours modelled on VS Code Light+ and Dark+, nudged where needed so
// every colour reaches 4.5:1 against its own background (codePalette.test.js).
export const PALETTE = {
  light: {
    background: '#f6f8fa', text: '#1f2328', keyword: '#0000c8', string: '#a31515', comment: '#587a3c',
    number: '#0b6e4f', title: '#795e26', type: '#1f6f8b', variable: '#001080', meta: '#6f42c1',
    addBg: '#d1f0d8', delBg: '#fbd5d5', hunk: '#0550ae',
  },
  dark: {
    background: '#1e1e1e', text: '#d4d4d4', keyword: '#569cd6', string: '#ce9178', comment: '#7ca668',
    number: '#b5cea8', title: '#dcdcaa', type: '#4ec9b0', variable: '#9cdcfe', meta: '#c586c0',
    addBg: '#1f3d2a', delBg: '#4b1f22', hunk: '#79c0ff',
  },
};

// The CSS variables that code.css reads.
export function paletteVars(darkMode) {
  const p = PALETTE[darkMode ? 'dark' : 'light'];
  return Object.fromEntries(Object.entries(p).map(([k, v]) => [`--code-${k}`, v]));
}
