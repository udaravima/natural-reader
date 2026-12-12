// Keycloak 26.8 renders two versions of the same account menu. Give the
// icon-only phone trigger the same accessible name as its desktop sibling.
function labelMenu() {
  const trigger = document.querySelector('header [data-testid="options-kebab-toggle"]');
  const name = document.querySelector('header [data-testid="options-toggle"]')?.textContent.trim();
  if (!trigger || !name) return false;
  if (!trigger.hasAttribute('aria-label') && !trigger.hasAttribute('aria-labelledby')) {
    trigger.setAttribute('aria-label', name);
  }
  return true;
}

if (!labelMenu()) {
  const observer = new MutationObserver(() => {
    if (labelMenu()) observer.disconnect();
  });
  observer.observe(document.body, { childList: true, subtree: true });
}
