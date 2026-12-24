import { apiFetch } from '../utils/apiFetch';

// Only explicit server opens get a session. A local file with identical
// content or a matching name must never send progress to the server.
export async function openPosition(host, port, docId, owner, notify) {
    const path = `/v1/docs/${docId}/position`;
    let saved;
    try {
        const response = await apiFetch(host, port, path, { signal: AbortSignal.timeout(4000) });
        if (!response.ok) throw new Error();
        saved = await response.json();
        if (!Number.isSafeInteger(saved.revision)) throw new Error();
    } catch {
        notify('Reading position sync unavailable. Using this browser only.', 5000);
        return null;
    }
    if (saved.owner !== owner) throw new Error('Account changed. Reopen the document.');

    // Coalesce continuous narration without waiting for it to stop. Only
    // one write can own a revision, even during a pagehide or document switch.
    let revision = saved.revision;
    let latest = saved;
    let timer, pending;
    let sending = false;
    let stopped = false;
    async function flush() {
        clearTimeout(timer);
        timer = null;
        if (!pending || sending || stopped) return;
        sending = true;
        const position = pending;
        pending = null;
        try {
            const response = await apiFetch(host, port, path, {
                method: 'PUT', keepalive: true,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ owner, revision, ...position }),
            });
            if (!response.ok) {
                stopped = true;
                notify(response.status === 409
                    ? 'Reading position changed elsewhere. Reopen the document to sync.'
                    : 'Reading position sync stopped. Reopen the document to retry.', 6000);
                return;
            }
            revision = (await response.json()).revision;
        } catch {
            stopped = true;
            notify('Reading position sync stopped. Reopen the document to retry.', 6000);
        } finally {
            sending = false;
            if (!timer && pending && !stopped) void flush();
        }
    }
    return {
        initial: { page: saved.page, sentenceIndex: saved.sentence_index },
        update(page, sentenceIndex) {
            if (stopped || (latest.page === page && latest.sentence_index === sentenceIndex)) return;
            latest = pending = { page, sentence_index: sentenceIndex };
            timer ??= setTimeout(flush, 5000);
        },
        flush,
    };
}
