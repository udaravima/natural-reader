import { useCallback, useEffect, useRef, useState } from 'react';

export const AUDIO_LIMIT = 24 * 1024 * 1024;

// Keep only complete pages, in this tab. A page is its sentences, and each sentence the clips of its
// pieces, as the player asks for them (`sentences` comes cut the same way). The normal player owns the
// short-lived object URLs. Deleting a page also releases those URLs.
export function useOfflinePages({ owner, docLoadId, fileName, voice, speed, server,
    page, sentences, ready, synthesize, timeout, release }) {
    const pages = useRef(new Map());
    const job = useRef(null);
    const [progress, setProgress] = useState('');
    const [used, setUsed] = useState(0);
    const [error, setError] = useState('');

    const cancel = useCallback(() => {
        job.current?.abort();
        job.current = null;
        setProgress('');
    }, []);

    const clear = useCallback(() => {
        cancel();
        if (pages.current.size) release();
        pages.current.clear();
        setUsed(0);
        setError('');
    }, [cancel, release]);

    useEffect(() => clear, [owner, docLoadId, fileName, voice, speed, server, clear]);

    // A tab restored from the back/forward cache can retain its JS heap.
    // A sign-out in another tab must also discard the clips in this one.
    useEffect(() => {
        const signedOut = event => {
            if (event.key === 'reader-sign-out') clear();
        };
        window.addEventListener('storage', signedOut);
        window.addEventListener('pagehide', clear);
        return () => {
            window.removeEventListener('storage', signedOut);
            window.removeEventListener('pagehide', clear);
        };
    }, [clear]);

    const canSave = Boolean(owner && fileName && server && ready && sentences.length && !progress);
    const save = async () => {
        if (!canSave || job.current || pages.current.has(page)) return;
        if (navigator.onLine === false) {
            setError('Connect to the voice server before saving another page.');
            return;
        }
        const controller = new AbortController();
        job.current = controller;
        setError('');
        const clips = [];
        let size = 0;
        try {
            for (const sentence of sentences) {
                setProgress(`Saving page ${page} · ${clips.length + 1} of ${sentences.length}`);
                const said = [];
                for (const piece of sentence) {
                    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(timeout * 1000)]);
                    const blob = await synthesize(piece, { signal, asBlob: true });
                    if (controller.signal.aborted) return;
                    if (!blob?.size || signal.aborted) throw new Error();
                    size += blob.size;
                    if (used + size > AUDIO_LIMIT) {
                        setError('Page exceeds remaining space. Delete saved audio or try a shorter page.');
                        return;
                    }
                    said.push(blob);
                }
                clips.push(said);
            }
            pages.current.set(page, clips);
            setUsed(used + size);
        } catch {
            if (!controller.signal.aborted) setError('Could not save the page. Check your connection and try again.');
        } finally {
            if (job.current === controller) cancel();
        }
    };

    const getPage = useCallback(number => pages.current.get(number), []);
    return { getPage, save, clear, cancel, canSave, progress, error, used, limit: AUDIO_LIMIT, page,
        saved: Array.from(pages.current.keys()).sort((a, b) => a - b) };
}
