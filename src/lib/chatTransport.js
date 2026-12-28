// Server-side chat helpers (C1: the browser no longer talks to Ollama, and
// Local mode is gone). The turn itself is src/lib/chatStream.js.
export const MODELS_PATH = '/v1/inference/models';

// The budget a 429 reports when the daily tokens are gone; null for any other refusal, other 429s included.
export async function budgetDetail(res) {
  if (res.status !== 429) return null;
  try {
    const body = await res.json();
    const detail = body?.detail;
    return detail && typeof detail === 'object' && 'remaining_tokens' in detail ? detail : null;
  } catch {
    return null;
  }
}

export function formatResetAt(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
