import { useEffect, useState } from 'react';

// One text follow-up per open chat. A steering instruction is a new user turn
// after the server saves the partial reply, so it goes through the normal
// permissions, context, budget and history checks.
export function useChatFollowUp({ userId, sessionId, last, busy, destination, send, interrupt }) {
    const [items, setItems] = useState({});
    const key = JSON.stringify([userId, sessionId]);
    const item = items[key];
    const ready = sessionId && last?.role === 'assistant' && last.status === 'streaming'
        && last.id && !last.id.startsWith('a-local-');
    const blocked = item && (item.failed || item.destination !== destination || item.turn !== last?.id
        || last.status === 'error' || (last.status === 'aborted' && !item.steer));

    function queue(text, steer = false) {
        if (!ready || item || !text.trim()) return false;
        const entry = { text: text.trim(), turn: last.id, destination, steer };
        setItems(old => ({ ...old, [key]: entry }));
        if (steer) interrupt(sessionId, last.id);
        return true;
    }

    function remove() {
        setItems(old => {
            const copy = { ...old };
            delete copy[key];
            return copy;
        });
    }

    useEffect(() => {
        if (!item || blocked || busy || !['complete', 'aborted'].includes(last?.status)) return;
        // Let the previous stream release its send lock. Cleanup cancels a
        // scheduled send on navigation, a target change or a StrictMode replay.
        const timer = setTimeout(async () => {
            setItems(old => {
                const copy = { ...old };
                delete copy[key];
                return copy;
            });
            let result;
            try { result = await send(item.text, [], { followUp: true }); }
            finally {
                if (!result?.sent) setItems(old => old[key] ? old : { ...old, [key]: { ...item, failed: true } });
            }
        }, 0);
        return () => clearTimeout(timer);
    }, [item, key, last, busy, blocked, send]);

    return { queue: ready && !item ? queue : null, item, blocked, remove };
}
