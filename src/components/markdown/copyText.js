// Copies text. Resolves 'copied' when the Clipboard API took it. Without one
// (plain http, old browsers) it selects the text in a temporary field so the
// person can press Ctrl+C, and resolves 'manual'. The field goes away on the
// next copy, click or key press.
export async function copyText(text) {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return 'copied';
    } catch { /* fall through to manual */ }
  }
  const field = document.createElement('textarea');
  field.value = text;
  field.setAttribute('readonly', '');
  field.setAttribute('aria-hidden', 'true');
  field.style.cssText = 'position:fixed;top:0;left:-9999px;opacity:0';
  document.body.appendChild(field);
  field.select();
  const cleanup = () => {
    field.remove();
    for (const ev of ['copy', 'pointerdown', 'keydown']) document.removeEventListener(ev, cleanup, true);
  };
  // Defer registering so the click that started this does not remove it.
  setTimeout(() => {
    for (const ev of ['copy', 'pointerdown']) document.addEventListener(ev, cleanup, true);
  }, 0);
  return 'manual';
}
