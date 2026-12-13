import { useChatFollowUp } from './useChatFollowUp';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { markdownToSpeech } from '../utils/markdownToSpeech';
import { apiFetch } from '../utils/apiFetch';
import { makeSessionStore } from '../lib/sessionStore';
import { MODELS_PATH, budgetDetail, formatResetAt } from '../lib/chatTransport';
import { postTurn, readEvents, stopTurn } from '../lib/chatStream';
import { applyEvent } from '../lib/chatEvents';
import { describeRefusal, refusalMessage, PROJECT_NOT_FOUND } from '../lib/apiErrors';
import { addPin as addPinReducer, removePin as removePinReducer, MAX_PINS } from './pins';
import { truncationMessage } from './inference';
import { textAttachmentWire } from '../utils/attachment';
import { useDocUse } from './useDocUse';
import { useChatScope } from './useChatScope';
import { usePersistedState } from './usePersistedState';

const SENTENCE_TERMINATOR = /(?<=[.!?])\s+/;
const MIN_TTS_LENGTH = 5;
// A spoken turn can follow a stopped one at once, and the server may still be saving that one.
const SAVE_WAIT_MS = 250;
const SAVE_WAIT_TRIES = 12;
const POLL_MS = 3000;   // how often a reloaded "still generating…" chat re-reads the server
// How often the chat list is re-read while a chat says a title is being written (helper spec §6). The server gives
// a pending title up after 3 minutes, so this stops by itself.
export const TITLE_POLL_MS = 4000;
const CHAT_NOT_FOUND = "This chat doesn't exist or you don't have access.";

const newSessionId = () => `s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const browserTimezone = () => {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; }
};

/**
 * Chat state for the SPA. The SERVER runs each turn (C1 spec §5): this hook
 * posts the new message, reads the typed event stream (lib/chatStream) and
 * renders it through the pure reducer (lib/chatEvents). What stays here: the
 * session list and switching, pins, and the read-aloud queue.
 *
 * TTS queue design (mirrors useTtsEngine's reader pattern):
 *   - Each enqueued sentence's synthesis starts lazily, at most N..N+2 in flight.
 *   - A single playback loop awaits items in order, so there's no audible gap.
 *   - Single chat audio element is reused; volume/speed read at play time.
 */
export function useChatEngine({
    selectedModel,
    chatTtsMode,        // 'streaming' | 'after-complete'
    chatAutoTts,        // bool — disables TTS entirely
    isLocalhost,        // bool — true means use Kokoro, false means Web Speech fallback
    selectedVoice,
    playbackSpeed,
    requestTimeout,
    apiHost,            // FastAPI host — chat turns, sessions and models
    apiPort,
    currentDocId,       // sha256 of the open doc (null if none) — the server decides what to do with it
    chatVisible = true,
    userId = null,      // the signed-in user: "Use this document" is kept per user and per chat (v2.4)
    synthesizeText,     // from useTtsEngine — returns Promise<blobUrl|null>
    playChatUrl,        // from useTtsEngine — plays a pre-fetched blob URL
    playChatSpeech,     // from useTtsEngine — Web Speech API fallback
    stopChatPlayback,   // from useTtsEngine — silences chat audio + speech synthesis
    showToast,
}) {
    // Toast at most once per offline streak; reset when the server answers again.
    const backendOfflineToastedRef = useRef(false);
    const sessionStore = useMemo(() => makeSessionStore({
        apiHost,
        apiPort,
        onBackendOffline: () => {
            if (backendOfflineToastedRef.current) return;
            backendOfflineToastedRef.current = true;
            showToast?.("Chat is offline — can't reach the server.", 4000);
        },
    }), [apiHost, apiPort, showToast]);
    const [messages, setMessages] = useState([]);
    const [pins, setPins] = useState([]);
    const pinsRef = useRef([]);
    pinsRef.current = pins;
    const [isStreaming, setIsStreaming] = useState(false);
    const [availableModels, setAvailableModels] = useState([]);
    // Daily inference budget from the gateway (server mode only): null =
    // unknown or unlimited; {remaining_tokens, reset_at} otherwise.
    const [inferenceBudget, setInferenceBudget] = useState(null);
    const [reachable, setReachable] = useState(null); // null=unknown, true/false
    const [speakingMessageId, setSpeakingMessageId] = useState(null); // which assistant msg is being read aloud

    const abortRef = useRef(null);
    // True from Send until the turn settles, including a legacy chat's import:
    // `isStreaming` is state, so a double Send in one render would miss it.
    const sendingRef = useRef(false);
    const sentenceBufferRef = useRef('');
    const messagesRef = useRef([]);
    messagesRef.current = messages;
    // Mirror of speakingMessageId for use inside async/then callbacks (avoids stale closures).
    const speakingMessageIdRef = useRef(null);
    const setSpeaking = (id) => { speakingMessageIdRef.current = id; setSpeakingMessageId(id); };

    // Prefetched playback queue. Each item:
    //   { kind: 'kokoro', urlPromise: Promise<blobUrl|null> }
    //   { kind: 'fallback', text: string }
    const chatQueueRef = useRef([]);
    const playbackGeneration = useRef(0);
    const chatPlayingRef = useRef(false);
    const chatPlaybackPromiseRef = useRef(Promise.resolve());

    // Session state — list metadata stays in React state for the sidebar; the
    // currently-loaded session's full record (including events log) sits in a ref
    // because we mutate it on every event without re-rendering.
    const [sessions, setSessions] = useState([]); // metadata only (no messages/events)
    const [activeSessionId, setActiveSessionId] = useState(null);
    const docUse = useDocUse(userId, activeSessionId);
    const activeSessionIdRef = useRef(null);
    const [events, setEvents] = useState([]); // events for the active session
    const eventsRef = useRef([]);              // mirror used inside async callbacks
    const activeSession = sessions.find(s => s.id === activeSessionId) || null;
    // What the chat is about: no document, the open one, or a project (C2.1 Task 17).
    const { scope, setScope, hold: holdScope, read: readScope, adopt: adoptScope, restore: restoreScope, clearProject } = useChatScope({
        docUse, activeSessionId, activeSession, hasDoc: Boolean(currentDocId),
    });

    // Read latest values via refs so the playback loop and queued items pick up
    // voice/speed/volume changes for not-yet-fetched items without re-creating callbacks.
    const ttsParamsRef = useRef({});
    ttsParamsRef.current = { isLocalhost, selectedVoice, playbackSpeed, requestTimeout };

    // Build a queue item with synthesis DEFERRED. Synthesis is triggered lazily
    // by the playback loop's prefetch (only N..N+2 in flight at once), mirroring
    // the reader's prefetchBuffer pattern. This avoids piling up parallel
    // requests against Kokoro's serializing asyncio lock — which previously
    // caused cascading per-sentence timeouts on long replies.
    const makeQueueItem = useCallback((spoken) => {
        const { isLocalhost } = ttsParamsRef.current;
        if (!isLocalhost) return { kind: 'fallback', text: spoken, urlPromise: null };
        return { kind: 'kokoro', text: spoken, urlPromise: null };
    }, []);

    // Kick off synthesis for a queue item if it hasn't started yet. Idempotent.
    const kickoffSynthesis = useCallback((item) => {
        if (!item || item.kind !== 'kokoro' || item.urlPromise) return;
        const { selectedVoice, playbackSpeed, requestTimeout } = ttsParamsRef.current;
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), requestTimeout * 1000);
        item.urlPromise = synthesizeText(item.text, {
            voice: selectedVoice,
            speed: playbackSpeed,
            signal: controller.signal,
        }).finally(() => clearTimeout(timeoutId));
    }, [synthesizeText]);

    // Drain the queue serially. Each iteration:
    //   1. shifts the current item
    //   2. kicks off synthesis for current + next two (bounded prefetch)
    //   3. awaits the current item's URL and plays it
    // New items pushed mid-playback (streaming auto-TTS) are picked up automatically.
    const runChatPlayback = useCallback(async () => {
        const generation = playbackGeneration.current;
        while (chatQueueRef.current.length > 0) {
            if (generation !== playbackGeneration.current || !chatPlayingRef.current) return;
            const item = chatQueueRef.current.shift();
            try {
                if (item.kind === 'kokoro') {
                    kickoffSynthesis(item);
                    // Prefetch the next two so they're ready by the time the loop reaches them.
                    if (chatQueueRef.current[0]) kickoffSynthesis(chatQueueRef.current[0]);
                    if (chatQueueRef.current[1]) kickoffSynthesis(chatQueueRef.current[1]);
                    const url = await item.urlPromise;
                    if (generation !== playbackGeneration.current || !chatPlayingRef.current) {
                        if (url) URL.revokeObjectURL(url);
                        return;
                    }
                    if (!url) continue; // synthesis failed silently — skip and keep going
                    await playChatUrl(url);
                    URL.revokeObjectURL(url);
                } else {
                    if (generation !== playbackGeneration.current || !chatPlayingRef.current) return;
                    await playChatSpeech(item.text);
                }
            } catch (e) {
                console.error('Chat TTS playback error:', e);
            }
        }
        if (generation === playbackGeneration.current) chatPlayingRef.current = false;
    }, [playChatUrl, playChatSpeech, kickoffSynthesis]);

    const ensurePlaybackRunning = useCallback(() => {
        if (chatPlayingRef.current) return;
        chatPlayingRef.current = true;
        chatPlaybackPromiseRef.current = runChatPlayback();
    }, [runChatPlayback]);

    const enqueueTts = useCallback((text) => {
        if (!chatAutoTts) return;
        // Strip markdown markup so the TTS doesn't vocalize "star star bold".
        const spoken = markdownToSpeech(text).trim();
        if (spoken.length < MIN_TTS_LENGTH) return;
        chatQueueRef.current.push(makeQueueItem(spoken));
        ensurePlaybackRunning();
    }, [chatAutoTts, makeQueueItem, ensurePlaybackRunning]);

    // Drop any pending Kokoro URLs in the queue when we cancel — they'd leak otherwise.
    const drainQueueAndRevoke = () => {
        const items = chatQueueRef.current;
        chatQueueRef.current = [];
        for (const item of items) {
            if (item.kind === 'kokoro' && item.urlPromise) {
                item.urlPromise.then(url => { if (url) URL.revokeObjectURL(url); }).catch(() => {});
            }
        }
    };

    // ----- SESSION MANAGEMENT -----
    const setActive = (id) => { activeSessionIdRef.current = id; setActiveSessionId(id); };

    // Persist pins immediately when a session already exists. Before the first
    // message there is no server session yet; pins ride along on each turn's
    // `session.pins`, which the server uses when that turn creates the chat.
    const persistPins = useCallback((next) => {
        const id = activeSessionIdRef.current;
        if (id) sessionStore.updateSessionPins(id, next);
    }, [sessionStore]);

    const addPin = useCallback((pin) => {
        const res = addPinReducer(pinsRef.current, pin);
        if (!res.added) {
            const msg = res.reason === 'duplicate' ? 'That passage is already pinned.'
                : res.reason === 'max-pins' ? `You can pin up to ${MAX_PINS} passages.`
                : 'Pinned context is full — remove a pin first.';
            showToast?.(msg, 3500);
            return false;
        }
        setPins(res.pins);
        persistPins(res.pins);
        return true;
    }, [showToast, persistPins]);

    const removePin = useCallback((id) => {
        const next = removePinReducer(pinsRef.current, id);
        setPins(next);
        persistPins(next);
    }, [persistPins]);

    const clearPins = useCallback(() => setPins([]), []);

    const syncedPhone = useRef(null);
    const listRequest = useRef(null);
    const phoneActivity = useRef(null);
    const refreshSessions = useCallback(async (background = false) => {
        if (background && listRequest.current) return;
        const request = {};
        listRequest.current = request;
        try {
            const list = await sessionStore.getRecentSessions({ background, phoneActivity: phoneActivity.current });
            if (!list || request !== listRequest.current) return;
            const calls = list.filter((s) => s.channel === 'phone');
            phoneActivity.current = { count: calls.length, latest: calls[0]?.updatedAt ?? null };
            setSessions(list);
        } finally {
            if (request === listRequest.current) listRequest.current = null;
        }
    }, [sessionStore]);

    // Chat titles (helper spec §6): whether a helper model is set up (it offers Generate title), and a re-read of the
    // list while any chat says a title is being written, so the new title shows without a reload. An admin can turn
    // the helper on or off at any time, so the answer is read again when the chat sidebar opens (ChatSidebar), when
    // the window is looked at again, and when Generate title is refused. No answer: what was known stays.
    const [helperOn, setHelperOn] = useState(false);
    const helperRead = useRef(null);
    const refreshHelper = useCallback(() => {
        helperRead.current ??= (async () => {
            try {
                const res = await apiFetch(apiHost, apiPort, '/v1/settings/helper');
                if (res?.ok) setHelperOn(Boolean((await res.json())?.on));
            } catch {
                // Generate title stays as it was; automatic titles don't depend on it
            } finally {
                helperRead.current = null;
            }
        })();
        return helperRead.current;
    }, [apiHost, apiPort]);
    useEffect(() => {
        refreshHelper();
        window.addEventListener('focus', refreshHelper);
        return () => window.removeEventListener('focus', refreshHelper);
    }, [refreshHelper]);

    // The assistant's profiles (profile library spec, "For a person"): the ones an admin left on, by name. A chat
    // keeps the profile its turns used; a pick made here goes with the next message and is remembered for new chats.
    // The server decides: a pick that is gone or off falls back to the chat's own or the default, and the turn's
    // `start` event says which it used. Read again when the window is looked at again; no answer keeps the list.
    const [profiles, setProfiles] = useState([]);
    const [rememberedProfile, setRememberedProfile] = usePersistedState('chatProfile', '');
    const [pickedProfile, setPickedProfile] = useState(null);   // picked in the open chat, not yet sent
    const [chatProfile, setChatProfile] = useState(null);       // the open chat's own: {id, name, removed}
    const profilesRead = useRef(null);
    const refreshProfiles = useCallback(() => {
        profilesRead.current ??= (async () => {
            try {
                const res = await apiFetch(apiHost, apiPort, '/v1/chat/profiles');
                const body = res?.ok ? await res.json() : null;
                if (Array.isArray(body?.profiles)) setProfiles(body.profiles);
            } catch {
                // the list stays as it was
            } finally {
                profilesRead.current = null;
            }
        })();
        return profilesRead.current;
    }, [apiHost, apiPort]);
    useEffect(() => {
        refreshProfiles();
        window.addEventListener('focus', refreshProfiles);
        return () => window.removeEventListener('focus', refreshProfiles);
    }, [refreshProfiles]);
    const remembered = activeSessionId === null && chatProfile === null
        && profiles.some((p) => p.id === rememberedProfile) ? rememberedProfile : null;
    // What the next message asks for; null lets the server choose (the chat's own, else the default).
    const askedProfile = pickedProfile ?? remembered;
    const askedProfileRef = useRef(askedProfile);   // read by sendMessage without re-creating it
    useEffect(() => { askedProfileRef.current = askedProfile; }, [askedProfile]);
    const profileId = askedProfile ?? chatProfile?.id ?? profiles.find((p) => p.isDefault)?.id ?? '';
    const setProfile = useCallback((id) => {
        setPickedProfile(id || null);
        setRememberedProfile(id || '');
    }, [setRememberedProfile]);
    const chatProfileFrom = (record) => (record && (record.profileId || record.profileName)
        ? { id: record.profileId ?? null, name: record.profileName ?? '', removed: Boolean(record.profileRemoved) }
        : null);

    useEffect(() => {
        if (!sessions.some((s) => s.titlePending)) return undefined;
        const t = setTimeout(() => { refreshSessions(); }, TITLE_POLL_MS);
        return () => clearTimeout(t);
    }, [sessions, refreshSessions]);

    const generateTitle = useCallback(async (id) => {
        const out = await sessionStore.generateTitle(id);
        if (!out?.ok) {
            if (out?.message) showToast?.(out.message, 5000);
            refreshHelper();   // refused: the helper may have been turned off since this page read it
            return false;
        }
        await refreshSessions();
        return true;
    }, [sessionStore, refreshSessions, refreshHelper, showToast]);

    // The server writes the chat's log (sent, tool calls, errors…). Re-read it
    // after a turn so the sidebar's Log is current.
    const refreshEvents = useCallback(async (id) => {
        const record = await sessionStore.getSession(id);
        if (record && activeSessionIdRef.current === id) {
            eventsRef.current = record.events || [];
            setEvents(eventsRef.current);
        }
    }, [sessionStore]);

    // Load an existing session into the active view. Stops anything currently playing.
    const switchToSession = useCallback(async (id) => {
        if (!id) return;
        // Cancel anything in flight before swapping content.
        if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; sendingRef.current = false; }
        chatPlayingRef.current = false;
        playbackGeneration.current++;
        drainQueueAndRevoke();
        stopChatPlayback();
        setSpeaking(null);
        sentenceBufferRef.current = '';

        refreshProfiles();   // an admin may have changed the list since: the chat shows who answers it
        const record = await sessionStore.getSession(id);
        setPickedProfile(null);
        setChatProfile(chatProfileFrom(record));
        if (!record) {
            // Stale id — drop it.
            setActive(null);
            eventsRef.current = [];
            setEvents([]);
            return;
        }
        syncedPhone.current = [id, record.updatedAt, record.messages?.length].join('/');
        setMessages(record.messages || []);
        setPins(record.pins || []);
        eventsRef.current = record.events || [];
        setEvents(eventsRef.current);
        // The opened chat's stored project is fresher than the list's. A legacy
        // browser-only chat has none (undefined), so the list and docUse decide.
        if (record.scopeProject !== undefined) holdScope(id, record.scopeProject);
        setActive(id);
        setIsStreaming(false);
    }, [stopChatPlayback, sessionStore, holdScope, refreshProfiles]);

    // Reset the chat view without deleting any saved sessions.
    const newSession = useCallback(() => {
        if (abortRef.current) { abortRef.current.abort(); abortRef.current = null; sendingRef.current = false; }
        chatPlayingRef.current = false;
        playbackGeneration.current++;
        drainQueueAndRevoke();
        stopChatPlayback();
        setSpeaking(null);
        sentenceBufferRef.current = '';

        setMessages([]);
        setPins([]);
        eventsRef.current = [];
        setEvents([]);
        setActive(null);
        setIsStreaming(false);
        setPickedProfile(null);
        setChatProfile(null);
        refreshProfiles();       // a new chat offers the profiles as they are now
        holdScope(null, null);   // a new chat starts without the last one's project
    }, [stopChatPlayback, holdScope, refreshProfiles]);

    // "Ask about this project": a new chat about {id, name}, held until its
    // first message (the chat has no session before then).
    const startProjectChat = useCallback((project) => {
        newSession();
        holdScope(null, { id: project.id, name: project.name });
    }, [newSession, holdScope]);

    const deleteSession = useCallback(async (id) => {
        await sessionStore.deleteSession(id);
        await refreshSessions();
        if (activeSessionIdRef.current === id) {
            // The active session was deleted — start fresh.
            newSession();
        }
    }, [refreshSessions, newSession, sessionStore]);

    const renameSession = useCallback(async (id, newTitle) => {
        const ok = await sessionStore.renameSession(id, newTitle);
        if (ok) await refreshSessions();
    }, [refreshSessions, sessionStore]);

    // Calls start outside this tab. Discover them only while chat is on screen.
    useEffect(() => {
        const refresh = () => {
            if (!document.hidden) refreshSessions(true);
        };
        if (!chatVisible) return undefined;
        refreshSessions();
        const timer = setInterval(refresh, 5000);
        document.addEventListener('visibilitychange', refresh);
        return () => {
            clearInterval(timer);
            document.removeEventListener('visibilitychange', refresh);
            listRequest.current = null;
        };
    }, [chatVisible, refreshSessions, userId]);

    // Flush any complete sentences from the rolling buffer; keep the trailing
    // partial fragment for the next chunk.
    const flushBufferedSentences = useCallback(() => {
        const buf = sentenceBufferRef.current;
        const parts = buf.split(SENTENCE_TERMINATOR);
        if (parts.length <= 1) return;
        // Last element is the (possibly incomplete) trailing fragment — keep it.
        sentenceBufferRef.current = parts[parts.length - 1];
        for (let i = 0; i < parts.length - 1; i++) {
            enqueueTts(parts[i]);
        }
    }, [enqueueTts]);

    // Every configured provider's models: [{id, provider, kind, name, capabilities}].
    const refreshModels = useCallback(async () => {
        try {
            const controller = new AbortController();
            const t = setTimeout(() => controller.abort(), 8000);
            const res = await apiFetch(apiHost, apiPort, MODELS_PATH, { signal: controller.signal });
            clearTimeout(t);
            if (!res.ok) throw new Error(`HTTP ${res.status}`);
            const data = await res.json();
            setAvailableModels(Array.isArray(data?.models) ? data.models.filter((m) => m && m.id) : []);
            setReachable(true);
            backendOfflineToastedRef.current = false;
            setInferenceBudget(data?.budget ?? null);
        } catch (e) {
            console.warn('Model list unavailable:', e.message);
            setAvailableModels([]);
            setReachable(false);
        }
    }, [apiHost, apiPort]);

    // Auto-refresh on host/port change (debounced so typing isn't a request storm)
    useEffect(() => {
        const handle = setTimeout(refreshModels, 400);
        return () => clearTimeout(handle);
    }, [refreshModels]);

    // Stop only the read-aloud — does NOT abort the reply the server is streaming.
    // Used by the per-message Stop button on assistant bubbles.
    const stopSpeaking = useCallback(() => {
        chatPlayingRef.current = false;     // signals runChatPlayback to exit on its next iteration
        playbackGeneration.current++;
        drainQueueAndRevoke();
        stopChatPlayback();                 // pauses current audio + speech synthesis
        setSpeaking(null);
    }, [stopChatPlayback]);

    // Manually start (or restart) read-aloud for a specific assistant message.
    // Useful when chatAutoTts is off, or to re-read a finished message later.
    const speakMessage = useCallback((messageId) => {
        const msg = messagesRef.current.find(m => m.id === messageId);
        if (!msg || msg.role !== 'assistant' || !msg.content) return;

        // Cancel any current playback + queued sentences before starting fresh.
        stopSpeaking();

        const cleaned = markdownToSpeech(msg.content).trim();
        if (!cleaned) return;
        const sentences = cleaned
            .replace(/\s+/g, ' ')
            .split(SENTENCE_TERMINATOR)
            .filter(s => s.trim().length >= MIN_TTS_LENGTH);
        if (sentences.length === 0) return;

        setSpeaking(messageId);
        // Eagerly fire synthesis for ALL sentences in parallel — Kokoro serializes
        // server-side anyway, so the first finishes quickly and later ones overlap
        // with playback of earlier ones. No audible gaps.
        for (const s of sentences) {
            chatQueueRef.current.push(makeQueueItem(s));
        }
        ensurePlaybackRunning();
        // When the queue drains, clear the indicator — but only if we're still
        // speaking the same message (a later speakMessage / stopSpeaking may have replaced us).
        const generation = playbackGeneration.current;
        chatPlaybackPromiseRef.current.then(() => {
            if (generation === playbackGeneration.current && speakingMessageIdRef.current === messageId) setSpeaking(null);
        });
    }, [stopSpeaking, makeQueueItem, ensurePlaybackRunning]);

    const requestStop = useCallback(async (sessionId, messageId) => {
        try {
            const res = await stopTurn(apiHost, apiPort, sessionId, messageId);
            if (!res.ok && res.status !== 404) throw new Error();
        } catch {
            showToast?.('Could not confirm Stop. Reopen the chat to check the reply.', 5000);
        }
    }, [apiHost, apiPort, showToast]);

    const stopStream = useCallback(() => {
        if (abortRef.current) {
            abortRef.current.abort('stop');
        } else {
            const last = messagesRef.current.at(-1);
            if (last?.status === 'streaming') requestStop(activeSessionIdRef.current, last.id);
        }
        // Hard stop: silence current audio, drop any queued sentences, reset playback state.
        // The user wants silence, not a partial sentence finishing.
        stopSpeaking();
        sentenceBufferRef.current = '';
        setIsStreaming(false);
    }, [stopSpeaking, requestStop]);

    // "Clear" in the sidebar starts a fresh blank session view. The active
    // session (if any) is preserved on disk and accessible via the sessions list.
    const clearHistory = useCallback(() => {
        newSession();
    }, [newSession]);

    // `options.web = {query}` is the user's yes to a web search the model
    // offered (C2.1 spec §5.8): it rides in this turn's context only, so the
    // server runs exactly that search and the next turn asks again.
    // `options.spoken = {onStart(messageId), onText(delta)}` is the speech window's
    // turn: it reads the reply aloud itself, so the chat's read-aloud stays out of it.
    // `options.diagramFix = {source, error}` rides in this turn's context only:
    // the server shows the model the broken diagram; the visible text stays short.
    // `options.heard = {messageId, chars}` cuts an earlier reply to what was played.
    const sendMessage = useCallback(async (userText, attachments = [], options = {}) => {
        const retryId = options?.retryOf;
        const original = retryId ? messagesRef.current.slice(-2) : null;
        if (retryId && (original[1]?.id !== retryId || original[0]?.role !== 'user')) return { sent: false };
        const savedRetry = retryId && !retryId.startsWith('a-local-');
        if (retryId && !savedRetry && original[0].model !== selectedModel && attachments.some((a) => a.sendReal)) {
            showToast?.('Choose the original model to retry with unmasked values.', 5000);
            return { sent: false };
        }
        const trimmed = (userText || '').trim();
        const webQuery = typeof options?.web?.query === 'string' ? options.web.query.trim() : '';
        const cleanAttachments = (attachments || []).filter((a) => a && a.kind);
        if (!savedRetry && !trimmed && cleanAttachments.length === 0 && pinsRef.current.length === 0) return { sent: false };
        if (sendingRef.current) return { sent: false };
        const giveBack = { sent: false, refused: true, text: userText, attachments };
        if (!selectedModel) {
            showToast?.('Pick a model first.', 4000);
            return giveBack;
        }

        // Lock TTS mode for THIS message.
        const spoken = options?.spoken;
        const heard = options?.heard;
        const readAloud = chatAutoTts && !spoken;
        const modeForThisMsg = spoken ? 'spoken' : chatTtsMode;

        // Which server session gets this turn?
        let sessionId = activeSessionIdRef.current;
        let isNew = false;
        // Read once, before the session id can change (a new or forked chat).
        const from = readScope(sessionId);
        if (sessionId && sessionStore.isLocalId(sessionId)) {
            // A pre-Postgres chat kept only in this browser: copy it to the
            // server (each continue of the browser copy makes a new server
            // chat, like today's fork-on-edit), then continue it there.
            const legacyId = sessionId;
            sendingRef.current = true;
            setIsStreaming(true);
            let forkedId;
            try {
                forkedId = await sessionStore.importLegacy(legacyId);
            } finally {
                sendingRef.current = false;
                setIsStreaming(false);
            }
            if (forkedId) refreshSessions();   // the copy shows in the sidebar whatever happens next
            if (activeSessionIdRef.current !== legacyId) {
                // The user switched chats during the copy: don't hijack that view.
                return giveBack;
            }
            if (!forkedId) {
                showToast?.("Couldn't copy this older chat to the server.", 5000);
                return giveBack;
            }
            sessionId = forkedId;
            adoptScope(forkedId, from);
            setActive(forkedId);
        }
        if (!sessionId) {
            sessionId = newSessionId();
            isNew = true;
            adoptScope(sessionId, from);
            setActive(sessionId);
            eventsRef.current = [];
            setEvents([]);
        }

        const now = Date.now();
        let userId = savedRetry ? original[0].id : `u-local-${now}`;
        let assistantId = `a-local-${now}`;
        let acceptedId;
        const acceptReply = (id) => {
            if (!id || id === assistantId) return;
            const previousId = assistantId;
            acceptedId = assistantId = id;
            setMessages((prev) => prev.map((m) => m.id === previousId ? { ...m, id } : m));
            if (speakingMessageIdRef.current === previousId) setSpeaking(id);
        };
        setMessages((prev) => [
            ...(retryId ? prev.slice(0, -2) : heard ? prev.map((m) => (m.id === heard.messageId ? { ...m, content: m.content.slice(0, heard.chars) } : m)) : prev),
            retryId ? original[0] : { role: 'user', content: trimmed, attachments: cleanAttachments.map((a) => (a.kind === 'text' ? textAttachmentWire(a).meta : a)), id: userId, timestamp: now, model: selectedModel },
            { role: 'assistant', content: '', thinking: '', id: assistantId, timestamp: now + 1, status: 'streaming', model: selectedModel }]);
        sentenceBufferRef.current = '';
        sendingRef.current = true;
        setIsStreaming(true);
        if (readAloud && speakingMessageIdRef.current !== null) stopSpeaking();
        const generation = playbackGeneration.current;
        if (readAloud) setSpeaking(assistantId);
        const controller = new AbortController();
        abortRef.current = controller;
        const updateAssistant = (fn) => setMessages((prev) => prev.map((m) => (m.id === assistantId ? fn(m) : m)));

        const body = {
            ...(!spoken ? { background: true } : {}),
            ...(savedRetry ? { retry_of: retryId } : {}),
            message: savedRetry ? {} : {
                content: trimmed,
                attachments: cleanAttachments.filter((a) => a.kind === 'text' || a.base64).map((a) => (a.kind === 'text'
                    ? textAttachmentWire(a).wire
                    : { id: a.id, kind: a.kind, mime: a.mimeType, name: a.name || '', size: a.size || 0, base64: a.base64 })),
            },
            model: selectedModel,
            // "No document": no document, so no prefetch, no document tools (v2.4 Task E).
            // A project chat sends the open document as well (the model may be
            // asked about "this page"). `project_id` is always sent: an id sets
            // the chat's scope, null clears it (C2.1 spec §5.1).
            context: {
                doc_id: (from.project || from.docEnabled) ? (currentDocId || null) : null,
                ...(from.library ? { library: true } : {}),
                project_id: from.project ? from.project.id : null,
                timezone: browserTimezone(),
                profile_id: askedProfileRef.current,
                ...(webQuery ? { web: { query: webQuery } } : {}),
                ...(spoken ? { spoken: true } : {}),
                ...(options?.diagramFix ? { diagram_fix: { source: options.diagramFix.source, error: options.diagramFix.error } } : {}),
            },
            // Always sent: the server uses it only when this turn creates the chat
            // (a retry after a first send that failed on the network included).
            session: { pins: pinsRef.current },
            ...(heard ? { heard: { message_id: heard.messageId, chars: heard.chars } } : {}),
        };

        let refused = false;
        let projectRefused = false;
        let completed = false;
        let replyText = '';
        try {
            const post = () => postTurn({ apiHost, apiPort, sessionId, body, signal: controller.signal,
                onStop: (id) => { acceptReply(id); requestStop(sessionId, assistantId); } });
            let res = await post();
            for (let tries = SAVE_WAIT_TRIES; (spoken || options?.followUp) && res.status === 409 && tries > 0; tries -= 1) {
                await new Promise((resolve) => { setTimeout(resolve, SAVE_WAIT_MS); });
                if (controller.signal.aborted) throw new DOMException('Aborted', 'AbortError');
                res = await post();
            }
            if (res.ok && !spoken) acceptReply(res.headers?.get('X-Chat-Turn'));
            if (!res.ok) {
                refused = true;
                const budget = await budgetDetail(res.clone());
                // Only the server's own "no such project" counts: any other 404
                // (the chat, a proxy) keeps the scope and shows its usual notice.
                if (res.status === 404 && from.project && await refusalMessage(res.clone()) === PROJECT_NOT_FOUND) {
                    // The project is gone, or the reader left it.
                    projectRefused = true;
                    showToast?.(PROJECT_NOT_FOUND, 5000);
                } else if (budget) {
                    setInferenceBudget(budget);
                    showToast?.(`Daily inference budget exhausted — resets at ${formatResetAt(budget.reset_at)}`, 6000);
                } else {
                    showToast?.(await describeRefusal(res, { notFound: CHAT_NOT_FOUND, tooLarge: 'Attachments' }), 5000);
                }
            } else {
                for await (const ev of readEvents(res.body)) {
                    if (controller.signal.aborted) break;
                    if (ev.type === 'start') {
                        // Adopt the server's ids so reload, read-aloud and pins line up.
                        const [oldUser, oldAssistant] = [userId, assistantId];
                        setMessages((prev) => prev.map((m) => (
                            m.id === oldUser ? { ...m, id: ev.userMessageId }
                                : m.id === oldAssistant ? { ...m, id: ev.messageId } : m)));
                        if (speakingMessageIdRef.current === oldAssistant) setSpeaking(ev.messageId);
                        if (isNew) refreshSessions();
                        userId = ev.userMessageId;
                        assistantId = ev.messageId;
                        if (!spoken) acceptedId = ev.messageId;
                        spoken?.onStart(ev.messageId);
                        // The profile the server used is now the chat's own; a pick made here has been sent.
                        if ('profileId' in ev && activeSessionIdRef.current === sessionId) {
                            setChatProfile(chatProfileFrom({ profileId: ev.profileId, profileName: ev.profileName }));
                            setPickedProfile(null);
                        }
                        continue;
                    }
                    updateAssistant((m) => applyEvent(m, ev));
                    if (ev.type === 'text-start' && replyText) {
                        // A later step's text is a new paragraph (as applyEvent
                        // does); read aloud, it also ends the sentence before it.
                        replyText += '\n\n';
                        spoken?.onText('\n\n');
                        if (generation === playbackGeneration.current && modeForThisMsg === 'streaming') {
                            sentenceBufferRef.current += '\n\n';
                            flushBufferedSentences();
                        }
                    } else if (ev.type === 'text-delta') {
                        replyText += ev.delta || '';
                        spoken?.onText(ev.delta || '');
                        if (generation === playbackGeneration.current && modeForThisMsg === 'streaming') {
                            sentenceBufferRef.current += ev.delta || '';
                            flushBufferedSentences();
                        }
                    } else if (ev.type === 'data-notice') {
                        showToast?.(ev.message, 4000);
                    } else if (ev.type === 'finish') {
                        completed = true;
                        const truncated = truncationMessage(ev.stats);
                        if (truncated) showToast?.(truncated, 7000);
                    } else if (ev.type === 'error') {
                        if (ev.code === 'budget_exhausted') {
                            showToast?.('Daily inference budget exhausted.', 6000);
                            refreshModels();   // re-reads the budget readout
                        } else {
                            showToast?.(`Chat failed: ${ev.message}`, 5000);
                        }
                    }
                }
                setReachable(true);
                backendOfflineToastedRef.current = false;
            }
            if (completed) {
                if (generation === playbackGeneration.current && modeForThisMsg === 'streaming') {
                    const tail = sentenceBufferRef.current.trim();
                    if (tail) enqueueTts(tail);
                    sentenceBufferRef.current = '';
                } else if (readAloud && generation === playbackGeneration.current) {
                    replyText.replace(/\s+/g, ' ').split(SENTENCE_TERMINATOR)
                        .filter((s) => s.trim().length >= MIN_TTS_LENGTH)
                        .forEach(enqueueTts);
                }
            }
        } catch (e) {
            if (!controller.signal.aborted || controller.signal.reason === 'stop') {
                if (acceptedId && !controller.signal.aborted) {
                    // A broken SSE connection can recover from the server's saved progress.
                    showToast?.('Connection lost. Checking for the rest of the reply…', 4000);
                } else if (savedRetry && !acceptedId) {
                    setMessages((prev) => prev.at(-1)?.id === assistantId ? [...prev.slice(0, -2), ...original] : prev);
                    if (!controller.signal.aborted) showToast?.('Could not retry. Check your connection.', 5000);
                } else if (controller.signal.aborted || e.name === 'AbortError') {
                    updateAssistant((m) => ({ ...m, status: 'aborted', finishReason: 'aborted', toolStatus: undefined,
                        retryAttachments: acceptedId ? undefined : cleanAttachments }));
                } else {
                    console.error('Chat error:', e);
                    setReachable(false);
                    showToast?.(`Chat failed: ${e.message}`, 5000);
                    updateAssistant((m) => ({ ...m, status: 'error', retryAttachments: cleanAttachments, toolStatus: undefined }));
                }
            }
        } finally {
            if (abortRef.current === controller) {
                abortRef.current = null;
                sendingRef.current = false;
                setIsStreaming(false);
            }
            if (refused && activeSessionIdRef.current === sessionId) {
                const localIds = new Set([userId, assistantId]);
                setMessages((prev) => retryId ? [...prev.slice(0, -2), ...original] : prev.filter((m) => !localIds.has(m.id)));
                if (isNew) setActive(null);
                if (projectRefused) {
                    // The server has cleared a stored scope: mirror it, and re-read the list to match.
                    clearProject(isNew ? null : sessionId);
                    refreshSessions();
                } else if (isNew) {
                    restoreScope(from);
                }
                setSpeaking(null);
            } else {
                // However the reply ended (finished, error event, dropped stream),
                // clear the read-aloud indicator once anything queued has played.
                if (readAloud) {
                    const readId = assistantId;
                    chatPlaybackPromiseRef.current.then(() => {
                        if (generation === playbackGeneration.current && speakingMessageIdRef.current === readId) setSpeaking(null);
                    });
                }
                refreshSessions();
                refreshEvents(sessionId);
            }
        }
        return refused ? giveBack : { sent: true };
    }, [selectedModel, chatTtsMode, chatAutoTts, apiHost, apiPort, currentDocId, readScope, adoptScope, restoreScope, clearProject,
        sessionStore, showToast, requestStop, stopSpeaking, flushBufferedSentences, enqueueTts, refreshSessions, refreshEvents, refreshModels]);

    // A reloaded chat whose reply the server is still writing: re-read it until
    // it settles. Server-side stale recovery (spec §5.5) guarantees it does,
    // even if the worker writing it died.
    const hasRemoteStreaming = !isStreaming && messages.some((m) => m.status === 'streaming');
    useEffect(() => {
        if (!hasRemoteStreaming || !activeSessionId) return undefined;
        const id = activeSessionId;
        let closed = false;
        let polling = false;
        const handle = setInterval(async () => {
            if (polling) return;
            polling = true;
            let record;
            try { record = await sessionStore.getSession(id); }
            catch { return; }
            finally { polling = false; }
            if (closed) return;
            if (!record || activeSessionIdRef.current !== id) return;
            if (abortRef.current) return;   // a local send started meanwhile: its stream owns the view
            setMessages(record.messages || []);
            setReachable(true);
            if (!record.messages?.some((m) => m.status === 'streaming')) refreshSessions();
            eventsRef.current = record.events || [];
            setEvents(eventsRef.current);
        }, POLL_MS);
        return () => { closed = true; clearInterval(handle); };
    }, [hasRemoteStreaming, activeSessionId, sessionStore, refreshSessions]);

    // Between phone turns no message is streaming. Reload only when the call
    // changed, without switching sessions or resetting playback, pins or scope.
    const phoneId = activeSession?.channel === 'phone' ? activeSession.id : null;
    const phoneVersion = phoneId ? [phoneId, activeSession.updatedAt, activeSession.messageCount].join('/') : null;
    useEffect(() => {
        if (!phoneId) syncedPhone.current = null;
        if (!chatVisible || !phoneId || isStreaming || hasRemoteStreaming || syncedPhone.current === phoneVersion) return;
        let closed = false;
        sessionStore.getSession(phoneId).then((record) => {
            if (closed || sendingRef.current || activeSessionIdRef.current !== phoneId) return;
            if (!record) {
                phoneActivity.current = null; // Retry the list and transcript after an outage.
                return;
            }
            syncedPhone.current = phoneVersion;
            setMessages(record.messages || []);
            eventsRef.current = record.events || [];
            setEvents(eventsRef.current);
        });
        return () => { closed = true; };
    }, [chatVisible, activeSession, phoneId, phoneVersion, isStreaming, hasRemoteStreaming, sessionStore]);

    const followUp = useChatFollowUp({
        userId, sessionId: activeSessionId, last: messages.at(-1), busy: isStreaming,
        destination: JSON.stringify([apiHost, apiPort, selectedModel, profileId, scope.kind,
            scope.project?.id, scope.kind === 'document' || scope.kind === 'project' ? currentDocId : null]),
        send: sendMessage,
        interrupt: (session, turn) => {
            stopSpeaking();
            requestStop(session, turn);
        },
    });

    return {
        messages,
        followUp,
        isStreaming,
        availableModels,
        inferenceBudget,
        reachable,
        sendMessage,
        stopStream,
        clearHistory,
        refreshModels,
        // Per-message read-aloud controls
        speakingMessageId,
        speakMessage,
        stopSpeaking,
        // Sessions + per-session event log
        sessions,
        activeSessionId,
        activeSession,
        events,
        newSession,
        switchToSession,
        deleteSession,
        renameSession,
        // Chat titles (helper spec §6)
        helperOn,
        refreshHelper,
        generateTitle,
        // The assistant's profile for the open chat (profile library spec)
        profiles,
        profileId,
        setProfile,
        refreshProfiles,
        currentProfile: chatProfile,
        removedProfile: chatProfile?.removed ? chatProfile.name : null,
        // "Use this document" for the active chat (v2.4 Task E)
        docUse,
        // What the chat is about: {kind: 'none'|'document'|'project', project?}
        scope,
        setScope,
        startProjectChat,
        // Persistent pinned-context
        pins,
        addPin,
        removePin,
        clearPins,
    };
}
