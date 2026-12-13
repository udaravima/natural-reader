/**
 * The chat turn transport (C1 spec §6, §7.1): POST the new message and read
 * the server-sent events back. Each event is one `data: {json}` line plus a
 * blank line; `data: [DONE]` ends the stream.
 */
import { apiFetch } from '../utils/apiFetch';

export const turnPath = (sessionId) => `/v1/chat/sessions/${encodeURIComponent(sessionId)}/turns`;

export function stopTurn(apiHost, apiPort, sessionId, messageId) {
    return apiFetch(apiHost, apiPort, `${turnPath(sessionId)}/${encodeURIComponent(messageId)}/stop`, {
        method: 'POST',
    });
}

export async function postTurn({ apiHost, apiPort, sessionId, body, signal, onStop }) {
    // If Stop arrives before the headers, wait for the assigned id so a late
    // cancellation can never hit a different reply. Navigation just detaches.
    const transport = body.background ? new AbortController() : null;
    let response;
    const abort = () => {
        if (signal.reason === 'stop') {
            if (!response) return;
            if (response.ok) onStop(response.headers.get('X-Chat-Turn'));
        }
        transport.abort();
    };
    if (transport) signal.addEventListener('abort', abort, { once: true });
    response = await apiFetch(apiHost, apiPort, turnPath(sessionId), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal: transport?.signal ?? signal,
    });
    if (transport && signal.aborted) {
        abort();
        throw new DOMException('Aborted', 'AbortError');
    }
    return response;
}

const dataOf = (frame) => frame.split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).replace(/^ /, ''))
    .join('\n');

// Yields parsed events; returns at [DONE]. An aborted fetch rejects the read
// with an AbortError, which propagates to the caller.
export async function* readEvents(body) {
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    try {
        for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buf += decoder.decode(value, { stream: true });
            buf = buf.replace(/\r\n/g, '\n');
            let cut;
            while ((cut = buf.indexOf('\n\n')) !== -1) {
                const data = dataOf(buf.slice(0, cut));
                buf = buf.slice(cut + 2);
                if (!data) continue;
                if (data === '[DONE]') return;
                try {
                    yield JSON.parse(data);
                } catch {
                    // a malformed frame is skipped, not fatal
                }
            }
        }
    } finally {
        try { reader.releaseLock(); } catch { /* a read still pending after an abort */ }
    }
}
