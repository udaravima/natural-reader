// Copies text. Resolves 'copied' when the Clipboard API took it. Without one
// (plain http, old browsers) or when it refuses, it selects the visible
// `element`'s contents so the person sees the highlight and can copy it with the keyboard,
// and resolves 'manual'. No helper element is created, so nothing is left in
// the page.
export async function copyText(text, element) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch { /* fall through to manual */ }
  }
  const selection = typeof window !== 'undefined' ? window.getSelection?.() : null;
  if (element && selection) selection.selectAllChildren(element);
  return 'manual';
}
