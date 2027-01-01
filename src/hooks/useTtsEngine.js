import { useState, useEffect, useEffectEvent, useMemo, useRef, useCallback } from 'react';
import { useOfflinePages } from './useOfflinePages';
import { KOKORO_VOICES } from '../constants';
import { apiFetch } from '../utils/apiFetch';
import { refusalMessage } from '../lib/apiErrors';
import { markdownToSpeech } from '../utils/markdownToSpeech';
import { concatWavs } from '../utils/wavConcat';
import { sentencePieces } from '../lib/speech/pieces';

const CHAT_VOICE_PATH = '/v1/chat/voice';
const VOICE_TOAST_GAP_MS = 10000;   // one refusal toast for a run of refused sentences
const NO_PIECE = { index: -1, piece: 0 };
const clipKey = ({ index, piece }) => `${index}.${piece}`;

/**
 * Manages TTS playback engine: audio caching, buffering, playback loop,
 * voice preview, selection reading, and audio download.
 *
 * Narration keeps playing in every view (chat, library, admin): the page text
 * comes from the document, not the on-screen canvas, so the loop turns pages
 * with the reader unmounted. One voice at a time: a chat reply read aloud
 * pauses the narration (pausedForChat says so; Read resumes it).
 */
export function useTtsEngine({
    textItems,
    textItemsPage,
    currentSentenceIndex, setCurrentSentenceIndex,
    playbackIndexRef,
    currentPage, setCurrentPage, docLoadId, readerId,
    numPages,
    selectedVoice,
    playbackSpeed,
    googleVoice = '',   // the person's Google voice for replies, '' for the admin's
    googleAccent = '',  // the person's English accent for Google's voices (en-US, en-GB, en-IN, en-AU), '' for the admin's
    isLocalhost,
    volume,
    apiHost,
    apiPort,
    requestTimeout,
    unlimitedBatchTimeout,
    backendAvailable,
    pdfFileName,
    setStatus, showToast,
}) {
    const [isPlaying, setIsPlaying] = useState(false);
    const [loopNonce, setLoopNonce] = useState(0);        // bumped to restart the narration loop (Skip)
    const kokoroDownRef = useRef(false);                  // the voice server stopped answering during this read
    const utteranceRef = useRef(null);                    // the browser-voice sentence being spoken
    // True while the narration is paused because a chat reply is being read.
    const [pausedForChat, setPausedForChat] = useState(false);
    // True after the user paused the narration with Pause (not Stop): it
    // still has a place in the document, so its controls stay in view.
    const [userPaused, setUserPaused] = useState(false);
    const isPlayingRef = useRef(false);
    useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
    const [isDownloading, setIsDownloading] = useState(false);
    const [isReadingSelection, setIsReadingSelection] = useState(false);
    const [isPreviewingVoice, setIsPreviewingVoice] = useState(false);
    // ID of the chat message currently being synthesized for download.
    // Lets each message bubble show its own spinner without blocking the
    // (separate) page-audio download state above.
    const [downloadingMessageId, setDownloadingMessageId] = useState(null);
    // Whole-book audiobook export: long-running, per-page synthesis. Kept
    // separate from per-page/per-message download states so the UI can show
    // a dedicated progress + cancel surface.
    //
    //   { current, total, label } | null
    const [bookProgress, setBookProgress] = useState(null);
    const bookAbortRef = useRef(null);

    // A long sentence is read in pieces: whole, it took longer to voice than the time limit, so the Reader was silent
    // through three tries and then gave up on the voice. The place in the document still counts sentences
    // (playbackIndexRef); `pieceRef` is the piece last begun, and of which sentence.
    const pieces = useMemo(() => textItems.map(sentencePieces), [textItems]);
    const pieceRef = useRef(NO_PIECE);
    // Where the reading is. After a jump to another sentence the last piece is no longer part of it.
    const placeNow = () => (pieceRef.current.index === playbackIndexRef.current
        ? pieceRef.current : { index: playbackIndexRef.current, piece: Infinity });
    // The sentence's next piece, else the next sentence with something to say; past the last one, the page's end.
    const placeAfter = ({ index, piece }) => {
        if (piece + 1 < (pieces[index]?.length ?? 0)) return { index, piece: piece + 1 };
        let next = index + 1;
        while (next < pieces.length && pieces[next].length === 0) next += 1;
        return { index: next, piece: 0 };
    };

    const audioCache = useRef(new Map());   // by clipKey
    // Bumped by clearCache: a clip whose synthesis started under an older
    // generation belongs to text that's no longer on screen (v2.2 Task B).
    const cacheGenRef = useRef(0);
    const pendingRequests = useRef(new Map()); // Track in-flight fetches to avoid duplicates
    const audioRef = useRef(new Audio());
    const voicePreviewRef = useRef(new Audio());
    const chatAudioRef = useRef(new Audio()); // Separate channel so chat TTS can't collide with reader TTS
    const retryCountRef = useRef(0);

    // The blob: URL the reader's <audio> element currently holds. It stays
    // alive until the element moves on to another URL (or unmount): a seek
    // or reload of the element fetches its src again, and a revoked URL
    // fails there with ERR_FILE_NOT_FOUND (the suspected cause of the error
    // the A1 walk saw on reopening a PDF — not reproduced since).
    const loadedUrlRef = useRef(null);
    const loadReaderAudio = useCallback((url) => {
        const previous = loadedUrlRef.current;
        audioRef.current.src = url;
        loadedUrlRef.current = url;
        if (!previous || previous === url) return;
        URL.revokeObjectURL(previous);
        // A clip that was left before its end is still in the cache, and choosing its sentence again would play nothing.
        audioCache.current.forEach((cached, key) => { if (cached === previous) audioCache.current.delete(key); });
    }, []);

    // Pure synthesis: returns a blob URL (or null on error). `synthesizeText` is Kokoro, for reader playback,
    // selection read and voice preview. `synthesizeChat` is the chat's voice, for its replies and Talk: the server
    // answers it with Kokoro, in this person's voice, or with Google, when an admin chose that.
    const voiceToastAtRef = useRef(0);
    const synthesizeAt = useCallback(async (path, text, { voice, speed, signal, onMeta, onRefused, asBlob } = {}) => {
        try {
            const response = await apiFetch(apiHost, apiPort, path, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    text,
                    voice: voice || selectedVoice,
                    speed: speed || playbackSpeed,
                    // The person's own Google voice, used when Google reads the replies (spec 2026-11-04-speech-choices).
                    ...(path === CHAT_VOICE_PATH && googleVoice ? { google_voice: googleVoice } : {}),
                    ...(path === CHAT_VOICE_PATH && googleAccent ? { google_accent: googleAccent } : {}),
                }),
                signal,
            });
            if (!response.ok) {
                // The chat voice may be Google's, which can refuse (quota, key): say why, once for a run of them. A reply
                // read aloud (onRefused) says it itself, with what happens next.
                const reason = path === CHAT_VOICE_PATH ? await refusalMessage(response) : null;
                onRefused?.({ status: response.status, reason });
                if (reason && !onRefused && Date.now() - voiceToastAtRef.current > VOICE_TOAST_GAP_MS) {
                    voiceToastAtRef.current = Date.now();
                    showToast?.(reason, 5000);
                }
                throw new Error('TTS Fail');
            }
            const data = await response.json();
            // Who spoke it and the server's own seconds, for Talk's timings (an older server says neither).
            if (data.engine_seconds != null) {
                onMeta?.({ engine: data.engine, where: data.where, engineSeconds: data.engine_seconds });
            }
            const b64 = data.audio_base64 || data.audio;
            const blob = await (await fetch(`data:audio/wav;base64,${b64}`)).blob();
            return asBlob ? blob : URL.createObjectURL(blob);
        } catch (err) {
            if (err.name !== 'AbortError') console.error('Synthesis error:', err);
            return null;
        }
    }, [apiHost, apiPort, selectedVoice, playbackSpeed, googleVoice, googleAccent, showToast]);
    const synthesizeText = useCallback((text, options) => synthesizeAt('/v1/synthesize', text, options),
        [synthesizeAt]);
    const synthesizeChat = useCallback((text, options) => synthesizeAt(CHAT_VOICE_PATH, text, options),
        [synthesizeAt]);

    // Play a single block of text on the chat audio channel, resolving when it ends.
    // Falls back to SpeechSynthesisUtterance when Kokoro isn't selected.
    const playSentence = useCallback((text) => {
        return new Promise((resolve) => {
            if (!text || !text.trim()) { resolve(); return; }

            if (!isLocalhost) {
                const ut = new SpeechSynthesisUtterance(text);
                ut.rate = playbackSpeed;
                ut.volume = volume;
                ut.onend = () => resolve();
                ut.onerror = () => resolve();
                window.speechSynthesis.speak(ut);
                return;
            }

            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), requestTimeout * 1000);
            synthesizeChat(text, {
                voice: selectedVoice,
                speed: playbackSpeed,
                signal: controller.signal,
            }).then((url) => {
                clearTimeout(timeoutId);
                if (!url) { resolve(); return; }
                chatAudioRef.current.volume = volume;
                chatAudioRef.current.src = url;
                chatAudioRef.current.onended = () => {
                    URL.revokeObjectURL(url);
                    resolve();
                };
                chatAudioRef.current.onerror = () => {
                    URL.revokeObjectURL(url);
                    resolve();
                };
                chatAudioRef.current.play().catch(() => resolve());
            });
        });
    }, [isLocalhost, selectedVoice, playbackSpeed, volume, requestTimeout, synthesizeChat]);

    // One voice at a time: a chat reply about to be read aloud pauses the
    // narration. Resuming is the reader's own Read button.
    const pauseReaderForChat = useCallback(() => {
        if (!isPlayingRef.current) return;
        isPlayingRef.current = false;
        setIsPlaying(false);
        audioRef.current.pause();
        window.speechSynthesis.cancel();
        setPausedForChat(true);
        setStatus('Paused for the chat reply');
    }, [setStatus]);

    // A pause can arrive during synthesis, before there is a clip to pause.
    const [chatPaused, setChatPaused] = useState(false);
    const pausedRef = useRef(false);
    const clipRef = useRef(null);

    const toggleChatPause = useCallback(() => {
        pausedRef.current = !pausedRef.current;
        setChatPaused(pausedRef.current);
        if (pausedRef.current) clipRef.current?.pause();
        else clipRef.current?.resume();
    }, []);

    // Holds the reading where it is until Resume, or Stop: a part of the reply got no voice (useChatEngine.js).
    const holdChat = useCallback(() => new Promise((resolve) => {
        const hold = {
            finish() {
                if (clipRef.current === hold) clipRef.current = null;
                resolve();
            },
            pause() {},
            resume() { hold.finish(); },
        };
        clipRef.current = hold;
        pausedRef.current = true;
        setChatPaused(true);
    }), []);

    const stopChatPlayback = useCallback(() => {
        chatAudioRef.current.pause();
        chatAudioRef.current.currentTime = 0;
        window.speechSynthesis.cancel();
        if (pausedRef.current && clipRef.current?.speech) window.speechSynthesis.resume();
        clipRef.current?.finish();
        pausedRef.current = false;
        setChatPaused(false);
    }, []);

    const playClip = useCallback((speech, source) => new Promise((resolve) => {
        if (!source) return resolve();
        pauseReaderForChat();
        const player = speech ? new SpeechSynthesisUtterance(source) : chatAudioRef.current;
        player.volume = volume;
        let started = false;
        const clip = {
            speech,
            finish() {
                if (clipRef.current === clip) clipRef.current = null;
                resolve();
            },
            pause() {
                if (speech) window.speechSynthesis.pause();
                else player.pause();
            },
            resume() {
                if (speech) {
                    if (started) window.speechSynthesis.resume();
                    else window.speechSynthesis.speak(player);
                    started = true;
                } else {
                    player.play().catch(() => {
                        if (!pausedRef.current) clip.finish();
                    });
                }
            },
        };
        clipRef.current = clip;
        if (speech) {
            player.rate = playbackSpeed;
            player.onend = clip.finish;
        } else {
            player.src = source;
            player.onended = clip.finish;
        }
        player.onerror = clip.finish;
        if (!pausedRef.current) clip.resume();
    }), [volume, playbackSpeed, pauseReaderForChat]);

    const playChatUrl = useCallback(url => playClip(false, url), [playClip]);
    const playChatSpeech = useCallback(text => playClip(true, text?.trim()), [playClip]);

    // --- VOLUME CONTROL ---
    useEffect(() => {
        audioRef.current.volume = volume;
    }, [volume]);

    // --- CACHE MANAGEMENT ---
    const clearCache = useCallback(() => {
        cacheGenRef.current += 1;
        // The loaded URL is left to loadReaderAudio (see loadedUrlRef).
        audioCache.current.forEach(url => { if (url !== loadedUrlRef.current) URL.revokeObjectURL(url); });
        audioCache.current.clear();
        pendingRequests.current.clear();
    }, []);

    useEffect(() => () => {
        audioCache.current.forEach(url => URL.revokeObjectURL(url));
        if (loadedUrlRef.current) URL.revokeObjectURL(loadedUrlRef.current);
    }, []);

    // Clear cache when page content changes (new textItems = new page)
    useEffect(() => {
        clearCache();
    }, [textItems, clearCache]);

    const pausedReaderUrl = useRef(null);
    const releaseOffline = useCallback(() => {
        clearCache();
        pausedReaderUrl.current = null;
        if (!loadedUrlRef.current) return;
        const player = audioRef.current;
        player.pause();
        player.removeAttribute('src');
        player.load();
        URL.revokeObjectURL(loadedUrlRef.current);
        loadedUrlRef.current = null;
        setIsPlaying(false);
        setUserPaused(false);
    }, [clearCache]);

    const offline = useOfflinePages({
        owner: readerId, docLoadId, fileName: pdfFileName, voice: selectedVoice, speed: playbackSpeed,
        server: isLocalhost, page: currentPage, sentences: pieces,
        ready: textItemsPage === currentPage && !isPlaying && !isDownloading && !bookProgress && backendAvailable !== false,
        synthesize: synthesizeText, timeout: requestTimeout, release: releaseOffline,
    });
    const { getPage } = offline;

    const fetchAudio = async (place) => {
        const text = pieces[place.index]?.[place.piece];
        if (!text) return null;
        const key = clipKey(place);
        if (audioCache.current.has(key)) return audioCache.current.get(key);

        const clip = getPage(currentPage)?.[place.index]?.[place.piece];
        if (clip) {
            const url = URL.createObjectURL(clip);
            audioCache.current.set(key, url);
            return url;
        }

        // If there's already a request in flight for this piece, wait for it
        if (pendingRequests.current.has(key)) {
            return pendingRequests.current.get(key);
        }

        const gen = cacheGenRef.current;
        const fetchPromise = (async () => {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), requestTimeout * 1000);
            try {
                const url = await synthesizeText(text, {
                    voice: selectedVoice,
                    speed: playbackSpeed,
                    signal: controller.signal,
                });
                if (url && gen !== cacheGenRef.current) {
                    // The page changed while this was synthesized: the clip is
                    // for text no longer shown, so it's dropped, not cached
                    // under the same place of the new page.
                    URL.revokeObjectURL(url);
                    return null;
                }
                if (url) audioCache.current.set(key, url);
                return url;
            } finally {
                clearTimeout(timeoutId);
                if (gen === cacheGenRef.current) pendingRequests.current.delete(key);
            }
        })();

        pendingRequests.current.set(key, fetchPromise);
        return fetchPromise;
    };

    // The reader's voice: the server's (Kokoro) when it is chosen and answering, else the browser's own. The
    // start-up check found it unreachable (backendAvailable false), or it failed three times mid-read.
    const usesServerVoice = () => isLocalhost && (getPage(currentPage) || (backendAvailable !== false && !kokoroDownRef.current));

    const prefetchBuffer = (place) => {
        const next = placeAfter(place);
        fetchAudio(next);
        fetchAudio(placeAfter(next));
    };

    // --- PLAYBACK CONTROLS ---
    const handlePlayPause = () => {
        setPausedForChat(false);
        setUserPaused(isPlaying);
        if (isPlaying) {
            pausedReaderUrl.current = audioRef.current.paused ? null : loadedUrlRef.current;
            setIsPlaying(false);
            audioRef.current.pause();
            window.speechSynthesis.cancel();
        } else {
            // A saved sentence may have been interrupted halfway through.
            // The loop increments before speaking. Replay it on a fresh
            // start, preserving the existing paused-clip resume path.
            if (!userPaused && !pausedForChat && currentSentenceIndex >= 0) {
                playbackIndexRef.current = currentSentenceIndex < textItems.length
                    ? currentSentenceIndex - 1 : -1;
                pieceRef.current = NO_PIECE;
            }
            setIsPlaying(true);
            retryCountRef.current = 0;
        }
    };

    const [timer, setTimer] = useState(null);
    const setMinutes = minutes => setTimer(minutes > 0
        ? { minutes, endsAt: Date.now() + minutes * 60000 } : null);
    const expireTimer = useEffectEvent(deadline => {
        if (timer !== deadline) return;
        setTimer(null);
        if (isPlaying && isPlayingRef.current && !isReadingSelection) {
            handlePlayPause();
            setStatus("Sleep timer paused narration");
        }
    });

    // Mobile browsers may suspend timeouts until the tab wakes up.
    useEffect(() => {
        if (!timer) return;
        let timeout;
        const check = () => {
            clearTimeout(timeout);
            const remaining = timer.endsAt - Date.now();
            if (remaining > 0) timeout = setTimeout(check, remaining);
            else expireTimer(timer);
        };
        check();
        // Chromium can resume a frozen tab while it is still hidden.
        document.addEventListener('resume', check);
        document.addEventListener('visibilitychange', check);
        window.addEventListener('pageshow', check);
        return () => {
            clearTimeout(timeout);
            document.removeEventListener('resume', check);
            document.removeEventListener('visibilitychange', check);
            window.removeEventListener('pageshow', check);
        };
    }, [timer]);

    // Pause without keeping the narration's controls in view (another
    // document was opened): unlike Stop, the place in the document stays.
    const pauseNarration = () => {
        setTimer(null);
        pausedReaderUrl.current = null;
        setPausedForChat(false);
        setUserPaused(false);
        if (!isPlaying) return;
        setIsPlaying(false);
        audioRef.current.pause();
        window.speechSynthesis.cancel();
    };

    const stopPlayback = () => {
        setTimer(null);
        pausedReaderUrl.current = null;
        setPausedForChat(false);
        setUserPaused(false);
        setIsPlaying(false);
        playbackIndexRef.current = -1;
        pieceRef.current = NO_PIECE;
        setCurrentSentenceIndex(-1);
        audioRef.current.pause();
        window.speechSynthesis.cancel();
        setStatus("Playback Stopped");
    };

    // Read a sentence someone chose, now. What is being heard stops, with the rest of a long sentence, and a stopped
    // clip never fires "ended", which is what the loop continues from. So this restarts the loop itself (loopNonce);
    // the loop reads the sentence after playbackIndexRef.
    const readFrom = (index) => {
        audioRef.current.pause();
        window.speechSynthesis.cancel();
        pausedReaderUrl.current = null;
        playbackIndexRef.current = index - 1;
        pieceRef.current = NO_PIECE;
        setCurrentSentenceIndex(index - 1);
        setPausedForChat(false);
        setUserPaused(false);
        setIsPlaying(true);
        setLoopNonce(n => n + 1);
    };

    // Skip reads the sentence after the one being heard. If nothing was audible yet (the next sentence was still being
    // generated), that one is passed over too, or Skip would only start it again. Between two pieces of a long
    // sentence, the rest of it is.
    const skipToNextSentence = () => {
        const heard = playbackIndexRef.current;
        if (!isPlaying) {
            if (currentSentenceIndex < textItems.length - 1) {
                audioRef.current.pause();
                window.speechSynthesis.cancel();
                setCurrentSentenceIndex(prev => prev + 1);
            }
            return;
        }
        const audible = !audioRef.current.paused || window.speechSynthesis.speaking;
        const coming = placeAfter(placeNow()).index;
        const next = audible || coming === heard ? heard + 1 : coming + 1;
        if (next <= textItems.length - 1) readFrom(next);
    };

    // A page turned while reading (the arrows, a chapter, a citation): the old page's sentence stops now and
    // the new page is read from its top. Without this the old clip played on over the new page, the loop saw
    // audio still playing and didn't start, and when the clip ended nothing was listening.
    const loopDocumentRef = useRef(docLoadId);
    const loopPageRef = useRef(currentPage);
    const pageDirectionRef = useRef(1);   // which way the page last moved: an empty page is passed over that way
    useEffect(() => {
        // App pauses the old narration on document replacement. Preserve
        // the new document's restored sentence even if its page differs.
        if (loopDocumentRef.current !== docLoadId) {
            loopDocumentRef.current = docLoadId;
            pieceRef.current = NO_PIECE;
            loopPageRef.current = currentPage;
            pageDirectionRef.current = 1;
            return;
        }
        if (loopPageRef.current === currentPage) return;
        pageDirectionRef.current = currentPage < loopPageRef.current ? -1 : 1;
        loopPageRef.current = currentPage;
        pieceRef.current = NO_PIECE;
        if (!isPlaying) return;
        audioRef.current.pause();
        window.speechSynthesis.cancel();
        playbackIndexRef.current = -1;
        setCurrentSentenceIndex(-1);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [currentPage, docLoadId]);

    // --- MAIN PLAYBACK LOOP ---
    useEffect(() => {
        if (!isPlaying) return;

        let active = true;

        const player = audioRef.current;
        const holdClip = () => {
            // Native interruptions can pause the element without invoking
            // the app's Pause button. Ignore ended clips and stale events
            // from a page change, skip, or handoff to chat.
            const url = loadedUrlRef.current;
            if (!active || !isPlayingRef.current || !player.paused || player.ended ||
                !url || audioCache.current.get(clipKey(placeNow())) !== url) return;
            pausedReaderUrl.current = url;
            setIsPlaying(false);
            setUserPaused(true);
            setStatus("Playback paused");
        };
        player.addEventListener('pause', holdClip);

        const playLoop = async () => {
            const place = placeAfter(placeNow());

            if (place.index >= textItems.length) {
                if (pieces.every((said) => said.length === 0) && pageDirectionRef.current < 0 && currentPage > 1) {
                    // Paging backwards by hand onto a page with nothing to read: keep going backwards, or
                    // the reader could never get past it while reading.
                    setStatus("Changing Page...");
                    setCurrentPage(p => p - 1);
                } else if (currentPage < numPages && getPage(currentPage) && !getPage(currentPage + 1)
                        && (navigator.onLine === false || backendAvailable === false)) {
                    setIsPlaying(false);
                    setUserPaused(true);
                    setStatus('Next page is not saved for offline listening');
                } else if (currentPage < numPages) {
                    setStatus("Changing Page...");
                    // Stop any ongoing audio so the guard condition passes
                    // when the effect re-runs with new textItems
                    audioRef.current.pause();
                    audioRef.current.currentTime = 0;
                    window.speechSynthesis.cancel();
                    setCurrentPage(p => p + 1);
                    playbackIndexRef.current = -1;
                    setCurrentSentenceIndex(-1);
                    retryCountRef.current = 0;
                } else {
                    stopPlayback();
                    setStatus("End of Document");
                }
                return;
            }

            const begin = () => {
                playbackIndexRef.current = place.index;
                pieceRef.current = place;
                setCurrentSentenceIndex(place.index);
            };

            if (usesServerVoice()) {
                setStatus("Generating Voice...");
                // Asked for first: the server voices one text at a time, in the order they come.
                const wanted = fetchAudio(place);
                prefetchBuffer(place);
                const url = await wanted;
                if (!active) return;

                // Commit position only after confirming effect is still active
                // (prevents StrictMode double-run from skipping sentences), and only with a sound: until then
                // the loop, now or after a pause, comes back to this same piece.
                if (url) {
                    begin();
                    retryCountRef.current = 0;
                    setStatus("Reading...");
                    loadReaderAudio(url);
                    audioRef.current.onended = () => {
                        // Revoked when the next clip replaces it.
                        audioCache.current.delete(clipKey(place));
                        if (active) playLoop();
                    };
                    player.play().catch(() => {
                        if (!active || loadedUrlRef.current !== url) return;
                        holdClip();
                        setStatus("Wait for interaction...");
                    });
                } else {
                    retryCountRef.current += 1;
                    if (retryCountRef.current >= 3) {
                        retryCountRef.current = 0;
                        if (typeof window.speechSynthesis?.speak === 'function') {
                            // Carry on with the browser's own voice, from this same piece.
                            kokoroDownRef.current = true;
                            showToast('The voice server isn\'t answering. Reading with the browser\'s voice.', 6000);
                            playLoop();
                        } else {
                            stopPlayback();
                            setStatus("Connection failed");
                            showToast('Server unreachable after 3 attempts. Check your connection and try again.', 6000);
                        }
                    } else {
                        setStatus(`Connection Error — Retry ${retryCountRef.current}/3...`);
                        setTimeout(() => {
                            if (active) playLoop();
                        }, 2000);
                    }
                }
            } else {
                // System voice — commit position immediately (no async gap)
                begin();
                setStatus("Using System Voice...");
                const ut = new SpeechSynthesisUtterance(pieces[place.index][place.piece]);
                ut.rate = playbackSpeed;
                ut.onend = () => {
                    if (active) playLoop();
                };
                utteranceRef.current = ut;
                window.speechSynthesis.speak(ut);
            }
        };

        // Keep the exact playhead only while this sentence still owns the loaded clip.
        // A page change or a new document invalidates the cached URL.
        const resume = pausedReaderUrl.current;
        pausedReaderUrl.current = null;
        if (resume && resume === loadedUrlRef.current &&
                resume === audioCache.current.get(clipKey(placeNow())) && !audioRef.current.ended) {
            audioRef.current.play().catch(() => {
                if (!active) return;
                pausedReaderUrl.current = resume;
                setIsPlaying(false);
                setUserPaused(true);
                setStatus("Wait for interaction...");
            });
        }
        const audible = !audioRef.current.paused;
        const speaking = window.speechSynthesis.speaking;
        // A page that has loaded with no sentences (blank, a figure, only a page number) has nothing to wait
        // for: playLoop passes it over. An empty list for a page still loading (textItemsPage isn't this page
        // yet) waits for its text.
        const nothingToRead = textItems.length === 0 && textItemsPage != null && textItemsPage === currentPage;
        if ((textItems.length > 0 || nothingToRead) && !audible && !speaking) {
            playLoop();
        } else if (audible) {
            // This run replaced the one that started the clip being heard (the page's text was handed over
            // again): the clip's "ended" must continue THIS loop, or the narration ends with it.
            audioRef.current.onended = () => {
                audioCache.current.delete(clipKey(placeNow()));
                if (active) playLoop();
            };
        } else if (speaking && utteranceRef.current) {
            utteranceRef.current.onend = () => {
                if (active) playLoop();
            };
        }

        return () => {
            active = false;
            player.removeEventListener('pause', holdClip);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isPlaying, textItems, textItemsPage, loopNonce]);

    // A server that failed mid-read is tried again on the next Play, and when it is found again.
    useEffect(() => {
        if (!isPlaying || backendAvailable) kokoroDownRef.current = false;
    }, [isPlaying, backendAvailable]);

    // --- SELECTION READING ---
    const readSelection = async () => {
        const selection = window.getSelection().toString().trim();
        if (!selection) {
            showToast('Select some text first', 3000);
            return;
        }

        setIsReadingSelection(true);
        setStatus("Reading selection...");

        if (isLocalhost) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), requestTimeout * 1000);
            try {
                const response = await apiFetch(apiHost, apiPort, '/v1/synthesize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        text: selection,
                        voice: selectedVoice,
                        speed: playbackSpeed
                    }),
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (!response.ok) throw new Error("TTS failed");
                const data = await response.json();
                const b64 = data.audio_base64;
                const blob = await (await fetch(`data:audio/wav;base64,${b64}`)).blob();
                const url = URL.createObjectURL(blob);

                loadReaderAudio(url);
                audioRef.current.onended = () => {
                    setIsReadingSelection(false);
                    setStatus("Selection read complete");
                };
                audioRef.current.play();
            } catch (e) {
                clearTimeout(timeoutId);
                console.error("Selection read error:", e);
                setIsReadingSelection(false);
                setStatus(e.name === 'AbortError' ? "Selection read timed out" : "Failed to read selection");
            }
        } else {
            const utterance = new SpeechSynthesisUtterance(selection);
            utterance.rate = playbackSpeed;
            utterance.onend = () => {
                setIsReadingSelection(false);
                setStatus("Selection read complete");
            };
            window.speechSynthesis.speak(utterance);
        }
    };

    const stopSelectionRead = () => {
        audioRef.current.pause();
        window.speechSynthesis.cancel();
        setIsReadingSelection(false);
        setStatus("Selection stopped");
    };

    // --- VOICE PREVIEW ---
    const previewVoice = async (voiceId) => {
        const voice = KOKORO_VOICES.find(v => v.id === voiceId);
        if (!voice || !voice.sampleText) return;

        voicePreviewRef.current.pause();
        window.speechSynthesis.cancel();
        setIsPreviewingVoice(true);
        setStatus(`Previewing ${voice.name}...`);

        if (isLocalhost && backendAvailable) {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), requestTimeout * 1000);
            try {
                const response = await apiFetch(apiHost, apiPort, '/v1/synthesize', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        text: voice.sampleText,
                        voice: voiceId,
                        speed: playbackSpeed
                    }),
                    signal: controller.signal
                });

                clearTimeout(timeoutId);

                if (!response.ok) throw new Error("TTS failed");
                const data = await response.json();
                const b64 = data.audio_base64;
                const blob = await (await fetch(`data:audio/wav;base64,${b64}`)).blob();
                const url = URL.createObjectURL(blob);

                voicePreviewRef.current.src = url;
                voicePreviewRef.current.volume = volume;
                voicePreviewRef.current.onended = () => {
                    setIsPreviewingVoice(false);
                    setStatus("Preview complete");
                    URL.revokeObjectURL(url);
                };
                voicePreviewRef.current.play();
            } catch (e) {
                clearTimeout(timeoutId);
                console.error("Voice preview error:", e);
                setIsPreviewingVoice(false);
                setStatus(e.name === 'AbortError' ? "Preview timed out" : "Preview failed");
            }
        } else {
            const utterance = new SpeechSynthesisUtterance(voice.sampleText);
            utterance.rate = playbackSpeed;
            utterance.onend = () => {
                setIsPreviewingVoice(false);
                setStatus("Preview complete");
            };
            window.speechSynthesis.speak(utterance);
        }
    };

    const stopVoicePreview = () => {
        voicePreviewRef.current.pause();
        window.speechSynthesis.cancel();
        setIsPreviewingVoice(false);
        setStatus("Preview stopped");
    };

    // --- DOWNLOAD PAGE AUDIO ---
    const downloadPageAudio = async () => {
        if (!textItems.length || !isLocalhost) {
            setStatus(isLocalhost ? "No text to download" : "Download requires Kokoro backend");
            return;
        }

        setIsDownloading(true);
        setStatus("Generating audio for page...");

        const controller = new AbortController();
        let timeoutId = null;
        if (!unlimitedBatchTimeout) {
            timeoutId = setTimeout(() => controller.abort(), requestTimeout * 4 * 1000);
        }

        try {
            const response = await apiFetch(apiHost, apiPort, '/v1/batch_synthesize', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sentences: textItems,
                    voice: selectedVoice,
                    speed: playbackSpeed
                }),
                signal: unlimitedBatchTimeout ? undefined : controller.signal
            });

            clearTimeout(timeoutId);

            if (!response.ok) throw new Error("Batch synthesis failed");

            const data = await response.json();
            const b64 = data.audio_base64;

            const byteCharacters = atob(b64);
            const byteNumbers = new Array(byteCharacters.length);
            for (let i = 0; i < byteCharacters.length; i++) {
                byteNumbers[i] = byteCharacters.charCodeAt(i);
            }
            const byteArray = new Uint8Array(byteNumbers);
            const blob = new Blob([byteArray], { type: 'audio/wav' });

            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${pdfFileName.replace(/\.(pdf|txt)$/i, '')}_page${currentPage}.wav`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            setStatus(`Downloaded page ${currentPage} audio (${Math.round(data.duration_seconds)}s)`);
        } catch (err) {
            clearTimeout(timeoutId);
            console.error("Download error:", err);
            setStatus(err.name === 'AbortError' ? "Download timed out" : "Failed to generate audio");
        } finally {
            setIsDownloading(false);
        }
    };

    // Generic text → .wav download. Used by the chat view to export an
    // assistant message's audio. Strips markdown via the same helper the
    // chat-playback path uses so the spoken output matches what's read aloud,
    // and splits into sentences so kokoro's batch endpoint can chunk them.
    //
    // `trackingId` is opaque — when provided we flip `downloadingMessageId`
    // to it so the originating UI can show a per-item spinner. The page-audio
    // download keeps using `isDownloading` separately.
    const downloadTextAudio = useCallback(async (text, filenameBase = 'audio', trackingId = null) => {
        if (!isLocalhost) {
            showToast?.('Audio download requires Kokoro backend (system voice has no file).', 4000);
            return false;
        }
        const cleaned = markdownToSpeech(text || '').trim();
        if (!cleaned) {
            showToast?.('Nothing to synthesize.', 3000);
            return false;
        }
        const sentences = cleaned
            .replace(/\s+/g, ' ')
            .split(/(?<=[.!?])\s+/)
            .map(s => s.trim())
            .filter(s => s.length > 0);
        if (sentences.length === 0) {
            showToast?.('Nothing to synthesize.', 3000);
            return false;
        }

        if (trackingId) setDownloadingMessageId(trackingId);
        const controller = new AbortController();
        const timeoutId = unlimitedBatchTimeout
            ? null
            : setTimeout(() => controller.abort(), requestTimeout * 4 * 1000);
        try {
            const response = await apiFetch(apiHost, apiPort, '/v1/batch_synthesize', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    sentences,
                    voice: selectedVoice,
                    speed: playbackSpeed,
                }),
                signal: unlimitedBatchTimeout ? undefined : controller.signal,
            });
            if (timeoutId) clearTimeout(timeoutId);
            if (!response.ok) throw new Error('Batch synthesis failed');

            const data = await response.json();
            const b64 = data.audio_base64;
            const byteCharacters = atob(b64);
            const byteNumbers = new Array(byteCharacters.length);
            for (let i = 0; i < byteCharacters.length; i++) {
                byteNumbers[i] = byteCharacters.charCodeAt(i);
            }
            const blob = new Blob([new Uint8Array(byteNumbers)], { type: 'audio/wav' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            // Keep the filename safe across OSes — strip path separators and
            // anything that tends to confuse Windows in particular.
            const safe = String(filenameBase).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'audio';
            a.download = `${safe}.wav`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            return true;
        } catch (err) {
            if (timeoutId) clearTimeout(timeoutId);
            console.error('Text audio download error:', err);
            showToast?.(
                err.name === 'AbortError' ? 'Download timed out.' : 'Failed to generate audio.',
                5000,
            );
            return false;
        } finally {
            if (trackingId) setDownloadingMessageId(null);
        }
    }, [isLocalhost, unlimitedBatchTimeout, requestTimeout, apiHost, apiPort, selectedVoice, playbackSpeed, showToast]);

    // Synthesize an entire document (PDF / TXT / MD) and download it as a
    // single WAV. Operates page-by-page so progress is visible and a single
    // bad page can't tank the whole job — failed pages are skipped with a
    // toast warning rather than aborting.
    //
    // `source`: the pages, [{ page: number, text: string }, ...] (one entry per
    // page), or an async function returning them. Pass the function: reading a
    // long book's text takes a while, and it then runs inside the export, with
    // its progress shown, Cancel live, and a second click refused.
    // `filenameBase`: name of the output file (extension is added).
    const downloadBookAudio = useCallback(async (source, filenameBase = 'audiobook') => {
        if (!isLocalhost) {
            showToast?.('Audiobook export requires the Kokoro backend.', 5000);
            return false;
        }

        // Re-entrancy guard — if a download is already in flight, surface the
        // existing one rather than starting a duplicate.
        if (bookAbortRef.current) {
            showToast?.('An audiobook is already being generated.', 4000);
            return false;
        }

        const controller = new AbortController();
        bookAbortRef.current = controller;
        let pages = Array.isArray(source) ? source : null;
        if (!pages) {
            setBookProgress({ current: 0, total: null, label: 'Reading the document…' });
            try {
                pages = await source();
            } catch (e) {
                console.error('Chunk extraction failed:', e);
                showToast?.(`Could not extract text: ${e.message}`, 5000);
                bookAbortRef.current = null;
                setBookProgress(null);
                return false;
            }
        }
        if (controller.signal.aborted) {
            setStatus?.('Audiobook export cancelled');
            bookAbortRef.current = null;
            setBookProgress(null);
            return false;
        }
        if (!Array.isArray(pages) || pages.length === 0) {
            showToast?.('No extractable text in this document.', 4000);
            bookAbortRef.current = null;
            setBookProgress(null);
            return false;
        }
        setBookProgress({ current: 0, total: pages.length, label: 'Preparing…' });

        // Run up to AUDIOBOOK_CONCURRENCY page-synth requests in parallel.
        // With one uvicorn worker this is a small win (requests still serialise
        // at the worker); with `uvicorn --workers N` it actually fans out across
        // CPU cores. Set conservatively — kokoro-onnx is memory-hungry and the
        // default Kokoro server is single-worker, so over-pipelining just
        // builds a queue without speeding anything up.
        const AUDIOBOOK_CONCURRENCY = 3;
        const wavBlobs = new Array(pages.length);
        let failed = 0;
        let completed = 0;
        let nextIdx = 0;
        try {
            const synthesizeOne = async (i) => {
                if (controller.signal.aborted) return;
                const { page, text } = pages[i] || {};
                const cleaned = (text || '').trim();
                if (!cleaned) return;
                const sentences = cleaned
                    .replace(/\s+/g, ' ')
                    .split(/(?<=[.!?])\s+/)
                    .map((s) => s.trim())
                    .filter((s) => s.length > 0);
                if (sentences.length === 0) return;

                try {
                    const response = await apiFetch(apiHost, apiPort, '/v1/batch_synthesize', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            sentences,
                            voice: selectedVoice,
                            speed: playbackSpeed,
                        }),
                        // Per-page call is bounded by the server; the outer loop
                        // is what's unbounded. User can cancel any time.
                        signal: controller.signal,
                    });
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    const data = await response.json();
                    const b64 = data.audio_base64;
                    if (!b64) throw new Error('No audio in response');
                    const byteCharacters = atob(b64);
                    const byteNumbers = new Uint8Array(byteCharacters.length);
                    for (let k = 0; k < byteCharacters.length; k++) {
                        byteNumbers[k] = byteCharacters.charCodeAt(k);
                    }
                    // Slot the blob at its page index so the final concat
                    // preserves the document's order even though we synthesised
                    // out-of-order.
                    wavBlobs[i] = new Blob([byteNumbers], { type: 'audio/wav' });
                } catch (e) {
                    if (e.name === 'AbortError') throw e;
                    console.warn(`Page ${page ?? i + 1} failed to synthesize:`, e);
                    failed += 1;
                }
            };

            const worker = async () => {
                while (true) {
                    if (controller.signal.aborted) return;
                    const i = nextIdx++;
                    if (i >= pages.length) return;
                    await synthesizeOne(i);
                    completed += 1;
                    // Report against the *latest* in-flight page so the label
                    // stays useful even with out-of-order completion.
                    const inflightPage = pages[Math.min(nextIdx, pages.length - 1)]?.page;
                    setBookProgress({
                        current: completed,
                        total: pages.length,
                        label: `Synthesizing page ${inflightPage ?? completed}…`,
                    });
                }
            };

            const poolSize = Math.min(AUDIOBOOK_CONCURRENCY, pages.length);
            await Promise.all(Array.from({ length: poolSize }, () => worker()));

            if (controller.signal.aborted) {
                setStatus?.('Audiobook export cancelled');
                return false;
            }
            const ordered = wavBlobs.filter(Boolean);
            if (ordered.length === 0) {
                showToast?.('No pages could be synthesized.', 5000);
                return false;
            }

            setBookProgress({ current: pages.length, total: pages.length, label: 'Stitching audio…' });
            const merged = await concatWavs(ordered);
            if (!merged) {
                showToast?.('Could not stitch the audio together.', 5000);
                return false;
            }

            const url = URL.createObjectURL(merged);
            const safe = String(filenameBase).replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || 'audiobook';
            const a = document.createElement('a');
            a.href = url;
            a.download = `${safe}.wav`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 0);

            if (failed > 0) {
                showToast?.(`Audiobook ready — ${failed} page(s) failed and were skipped.`, 6000);
            } else {
                setStatus?.(`Audiobook downloaded (${ordered.length} page${ordered.length === 1 ? '' : 's'})`);
            }
            return true;
        } catch (e) {
            if (e.name === 'AbortError') {
                setStatus?.('Audiobook export cancelled');
                return false;
            }
            console.error('Audiobook export failed:', e);
            showToast?.(`Audiobook export failed: ${e.message}`, 6000);
            return false;
        } finally {
            bookAbortRef.current = null;
            setBookProgress(null);
        }
    }, [isLocalhost, apiHost, apiPort, selectedVoice, playbackSpeed, showToast, setStatus]);

    const cancelBookDownload = useCallback(() => {
        bookAbortRef.current?.abort();
    }, []);

    return {
        // State
        isPlaying, setIsPlaying,
        pausedForChat,
        // The narration has a place in the document: playing, or paused by
        // the user or for a chat reply (not stopped, not finished).
        narrationHeld: isPlaying || pausedForChat || userPaused,
        isDownloading,
        downloadingMessageId,
        bookProgress,
        isReadingSelection,
        isPreviewingVoice,

        // Actions
        offline,
        sleepTimer: { ...timer, setMinutes },
        handlePlayPause,
        pauseNarration,
        stopPlayback,
        readFrom,
        skipToNextSentence,
        readSelection,
        stopSelectionRead,
        previewVoice,
        stopVoicePreview,
        downloadPageAudio,
        downloadTextAudio,
        downloadBookAudio,
        cancelBookDownload,
        clearCache,

        // Reusable helpers (used by useChatEngine for AI response playback)
        synthesizeText,
        synthesizeChat,
        playSentence,        // legacy synth+play (kept for any callers that want both in one)
        playChatUrl,         // play a pre-fetched blob URL on the chat audio channel
        playChatSpeech,      // Web Speech API fallback for !isLocalhost
        stopChatPlayback, holdChat, chatPaused, toggleChatPause,
        chatAudioRef,        // plays the reply; the read-aloud button's drawing moves to it
        audioRef,            // plays the page; the Reader's play button moves to it
        isLocalhost,
        selectedVoice,
        playbackSpeed,
        requestTimeout,
    };
}
