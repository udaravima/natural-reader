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
        notify('Reading position sync unavailable. Using this browser only. Reopen from the Library when connected.', 5000);
        return null;
    }
    if (saved.owner !== owner) throw new Error('Account changed. Reopen the document.');

    // Coalesce continuous narration without waiting for it to stop. Only
    // one write can own a revision, even during a pagehide or document switch.
    let revision = saved.revision;
    let latest = saved;
    let timer, pending;
    let sending = false;
    let failure = null;
    let listener;
    function stop(reason) {
        clearTimeout(timer);
        timer = null;
        failure = reason;
        if (listener) listener(reason);
        else notify('Could not confirm the previous position. Reopen from the Library to check.', 6000);
    }
    async function flush() {
        clearTimeout(timer);
        timer = null;
        if (!pending || sending || failure) return;
        sending = true;
        const position = pending;
        pending = null;
        try {
            const response = await apiFetch(host, port, path, {
                method: 'PUT', keepalive: true, signal: AbortSignal.timeout(10000),
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ owner, revision, ...position }),
            });
            if (!response.ok) {
                if (response.status === 409) stop('conflict');
                else if (response.status >= 500 || response.status === 408) stop('retry');
                else stop('blocked');
                return;
            }
            const savedRevision = (await response.json()).revision;
            if (savedRevision !== revision + 1) throw new Error();
            revision = savedRevision;
            listener?.(null);
        } catch {
            stop('retry');
        } finally {
            sending = false;
            if (!timer && pending && !failure) void flush();
        }
    }
    return {
        initial: { page: saved.page, sentenceIndex: saved.sentence_index },
        update(page, sentenceIndex) {
            if ((failure && failure !== 'retry') || (latest.page === page && latest.sentence_index === sentenceIndex)) return;
            latest = pending = { page, sentence_index: sentenceIndex };
            if (failure) return;
            timer ??= setTimeout(flush, 5000);
        },
        onSyncStatus(callback) {
            listener = callback;
            return () => { listener = null; };
        },
        retry() {
            if (failure !== 'retry' || sending) return;
            // A lost response may hide a committed save. Keep the original
            // revision so the server can reject a stale or duplicate write.
            failure = null;
            pending = { page: latest.page, sentence_index: latest.sentence_index };
            listener?.('saving');
            return flush();
        },
        flush,
    };
}
