import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { nowSaying } from '../lib/speech/nowSaying';
import { useChatEngine } from './useChatEngine';
import { postTurn } from '../lib/chatStream';
import { apiFetch } from '../utils/apiFetch';
import { MODELS_PATH } from '../lib/chatTransport';
import { bodyOf, loadFixture, sseText } from '../lib/chatFixtures.testutil';

vi.mock('../lib/chatStream', async (importOriginal) => ({ ...(await importOriginal()), postTurn: vi.fn() }));
vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));

// vi.hoisted: vi.mock factories run before this file's own top-level code.
const store = vi.hoisted(() => ({
    getRecentSessions: vi.fn(async () => []),
    getSession: vi.fn(async () => null),
    deleteSession: vi.fn(async () => true),
    renameSession: vi.fn(async () => true),
    updateSessionPins: vi.fn(async () => true),
    importLegacy: vi.fn(async () => 's-imported'),
    isLocalId: vi.fn(() => false),
}));
// The options the hook passed to makeSessionStore (its onBackendOffline hook).
const storeOpts = vi.hoisted(() => ({ current: null }));
vi.mock('../lib/sessionStore', () => ({ makeSessionStore: (opts) => { storeOpts.current = opts; return store; } }));

const MODELS = [{ id: 'ollama:m', provider: 'ollama', kind: 'ollama', name: 'm', capabilities: {} }];
const ok = (events) => ({ ok: true, status: 200, body: bodyOf(sseText(events)), clone() { return this; } });
const refusal = (status, detail) => ({ ok: false, status, json: async () => ({ detail }), clone() { return this; } });

const baseProps = (over = {}) => ({
    selectedModel: 'ollama:m', chatTtsMode: 'after-complete', chatAutoTts: false,
    isLocalhost: false, selectedVoice: 'af_heart',
    playbackSpeed: 1, requestTimeout: 15, apiHost: '', apiPort: '8000', currentDocId: 'a'.repeat(64),
    synthesizeText: vi.fn(), playChatUrl: vi.fn(), playChatSpeech: vi.fn(), stopChatPlayback: vi.fn(),
    holdChat: vi.fn(async () => {}), showToast: vi.fn(), ...over,
});

beforeEach(() => {
    // Reset (not just clear): a test's mockImplementation / leftover *Once
    // values must not leak into the next test. vi.fn(impl) resets to `impl`.
    vi.resetAllMocks();
    apiFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ models: MODELS, budget: null }) });
});
afterEach(() => vi.useRealTimers());

describe('useChatEngine — spoken turns', () => {
    const spokenProps = () => baseProps({
        chatAutoTts: true, chatTtsMode: 'streaming', isLocalhost: true, synthesizeText: vi.fn(async () => 'blob:x'),
    });

    it('hands the reply to the speech window instead of reading it aloud itself', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const props = spokenProps();
        const { result } = renderHook(() => useChatEngine(props));
        const text = [];
        let id;
        await act(async () => {
            await result.current.sendMessage('Hi', [], {
                spoken: { onStart: (messageId) => { id = messageId; }, onText: (delta) => text.push(delta) },
            });
        });
        expect(text.join('')).toBe('Hello there.');
        expect(id).toBe(result.current.messages[1].id);
        expect(props.synthesizeText).not.toHaveBeenCalled();
    });

    it('says the turn is spoken, carries what was heard', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => {
            await result.current.sendMessage('Hi', [], {
                spoken: { onStart() {}, onText() {} }, heard: { messageId: 'a-1', chars: 12 },
            });
        });
        const { body } = postTurn.mock.calls[0][0];
        expect(body.context.spoken).toBe(true);
        expect(body).not.toHaveProperty('settings');
        expect(body.heard).toEqual({ message_id: 'a-1', chars: 12 });
    });

    it('a typed turn sends none of it', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.sendMessage('Hi'); });
        const { body } = postTurn.mock.calls[0][0];
        expect(body.context.spoken).toBeUndefined();
        expect(body.heard).toBeUndefined();
    });

    it('cuts the reply on screen to what was heard', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.sendMessage('Hi'); });
        const replyId = result.current.messages[1].id;
        postTurn.mockResolvedValue(ok(loadFixture('plain').map((e) => (e.type === 'start'
            ? { ...e, messageId: 'a-next', userMessageId: 'u-next' } : e))));
        await act(async () => {
            await result.current.sendMessage('Wait', [], {
                spoken: { onStart() {}, onText() {} }, heard: { messageId: replyId, chars: 5 },
            });
        });
        expect(result.current.messages[1].content).toBe('Hello');
    });

    it('waits while the stopped turn is still being saved', async () => {
        postTurn.mockResolvedValueOnce(refusal(409, { error: 'turn_in_progress', message: 'Still writing.' }));
        postTurn.mockResolvedValueOnce(ok(loadFixture('plain')));
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        let outcome;
        await act(async () => {
            outcome = await result.current.sendMessage('Hi', [], { spoken: { onStart() {}, onText() {} } });
        });
        expect(postTurn).toHaveBeenCalledTimes(2);
        expect(outcome.sent).toBe(true);
        expect(props.showToast).not.toHaveBeenCalled();
    });

    it('a typed turn is refused at once, as ever', async () => {
        postTurn.mockResolvedValue(refusal(409, { error: 'turn_in_progress', message: 'Still writing.' }));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(postTurn).toHaveBeenCalledTimes(1);
    });

    it('sends straight after a stop, with the old props still in hand', async () => {
        postTurn.mockImplementationOnce(async ({ signal }) => new Promise((_, reject) => {
            signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
        }));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        let first;
        act(() => { first = result.current.sendMessage('Hi'); });
        await waitFor(() => expect(result.current.isStreaming).toBe(true));
        const stale = result.current.sendMessage;   // what a callback made during the reply holds
        await act(async () => { result.current.stopStream(); await first; });
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        let outcome;
        await act(async () => { outcome = await stale('Next', [], { spoken: { onStart() {}, onText() {} } }); });
        expect(outcome.sent).toBe(true);
    });
});

describe('useChatEngine — turns', () => {
    it('posts one turn, adopts the server ids and renders the streamed reply', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        let out;
        await act(async () => { out = await result.current.sendMessage('Hi'); });
        expect(out).toEqual({ sent: true });
        const [{ sessionId, body }] = postTurn.mock.calls[0];
        expect(sessionId).toMatch(/^s-/);
        expect(body).toMatchObject({
            message: { content: 'Hi', attachments: [] }, model: 'ollama:m',
            context: { doc_id: 'a'.repeat(64) }, session: { pins: [] },
        });
        const [user, assistant] = result.current.messages;
        expect(user.id).toBe('<user-message-id>');
        expect(assistant).toMatchObject({ id: '<message-id>', content: 'Hello there.', status: 'complete' });
        expect(store.getSession).toHaveBeenCalled();          // the server-written log is re-read
    });

    // Fix round 1 (controller ruling): the server reads `session.pins` only when
    // the turn creates the chat, so sending them every time is harmless — and a
    // first send that failed on the network no longer loses them on the retry.
    it('sends the pins with every turn, so a retried first send still carries them', async () => {
        const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
        const pin = { id: 'p1', doc_id: 'd', fileName: 'f.md', page: 1, kind: 'selection', text: 'cheese' };
        postTurn.mockRejectedValueOnce(new TypeError('Failed to fetch'));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        act(() => { result.current.addPin(pin); });
        await act(async () => { await result.current.sendMessage('one'); });
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        await act(async () => { await result.current.sendMessage('two'); });
        expect(postTurn.mock.calls[1][0].sessionId).toBe(postTurn.mock.calls[0][0].sessionId);
        expect(postTurn.mock.calls[1][0].body.session).toEqual({ pins: [pin] });
        errSpy.mockRestore();
    });

    it('a refusal removes the optimistic messages and gives the text back', async () => {
        postTurn.mockResolvedValue(refusal(409, { error: 'turn_in_progress', message: 'A reply is still being written in this chat.' }));
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        let out;
        await act(async () => { out = await result.current.sendMessage('Hi'); });
        expect(out).toMatchObject({ sent: false, refused: true, text: 'Hi' });
        expect(result.current.messages).toEqual([]);
        expect(result.current.activeSessionId).toBeNull();   // the refused NEW chat never existed
        expect(props.showToast).toHaveBeenCalledWith('A reply is still being written in this chat.', 5000);
    });

    it('a 429 shows the budget notice and never streams', async () => {
        postTurn.mockResolvedValue(refusal(429, { error: 'budget_exhausted', remaining_tokens: 0, reset_at: '2026-09-28T00:00:00Z' }));
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(result.current.inferenceBudget).toMatchObject({ remaining_tokens: 0 });
        expect(props.showToast.mock.calls[0][0]).toMatch(/budget exhausted/);
    });

    it('a 429 for too many replies at once says so, and leaves the budget alone', async () => {
        const message = 'You already have 3 replies being written. Wait for one to finish, or stop one.';
        postTurn.mockResolvedValue(refusal(429, { error: 'too_many_turns', limit: 3, message }));
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        const before = result.current.inferenceBudget;
        let out;
        await act(async () => { out = await result.current.sendMessage('Hi'); });
        expect(props.showToast).toHaveBeenCalledWith(message, 5000);
        expect(result.current.inferenceBudget).toEqual(before);
        expect(out).toMatchObject({ sent: false, refused: true, text: 'Hi' });
    });

    it('Stop aborts the request and marks the reply aborted, keeping the partial text', async () => {
        const events = loadFixture('plain').filter((e) => !['text-end', 'finish-step', 'finish'].includes(e.type));
        // A body that hands out the partial reply, then blocks like a live
        // stream until the request's signal is aborted.
        postTurn.mockImplementation(async ({ signal }) => ({ ok: true, status: 200, clone() { return this; }, body: {
            getReader: () => {
                const inner = bodyOf(events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')).getReader();
                return {
                    read: async () => {
                        const r = await inner.read();
                        if (!r.done) return r;
                        await new Promise((resolve) => signal.addEventListener('abort', resolve));
                        const err = new Error('aborted'); err.name = 'AbortError'; throw err;
                    },
                    releaseLock() {},
                };
            } } }));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        let sending;
        act(() => { sending = result.current.sendMessage('Hi'); });
        await waitFor(() => expect(result.current.messages[1]?.content).toBe('Hello there.'));
        await act(async () => { result.current.stopStream(); await sending; });
        expect(postTurn.mock.calls[0][0].signal.aborted).toBe(true);
        expect(result.current.messages[1]).toMatchObject({ status: 'aborted', content: 'Hello there.' });
        expect(result.current.isStreaming).toBe(false);
    });

    it('continuing a legacy browser-only chat imports it first', async () => {
        store.isLocalId.mockImplementation((id) => id === 's-legacy');
        store.getSession.mockResolvedValueOnce({ id: 's-legacy', messages: [], events: [], pins: [] });
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.switchToSession('s-legacy'); });
        await act(async () => { await result.current.sendMessage('continue'); });
        expect(store.importLegacy).toHaveBeenCalledWith('s-legacy');
        expect(postTurn.mock.calls[0][0].sessionId).toBe('s-imported');
        expect(result.current.activeSessionId).toBe('s-imported');
    });

    it('a second Send while a legacy chat is being copied does not import it twice', async () => {
        store.isLocalId.mockImplementation((id) => id === 's-legacy');
        store.getSession.mockResolvedValueOnce({ id: 's-legacy', messages: [], events: [], pins: [] });
        let finishImport;
        store.importLegacy.mockImplementationOnce(() => new Promise((resolve) => { finishImport = resolve; }));
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.switchToSession('s-legacy'); });
        let first; let second;
        act(() => { first = result.current.sendMessage('one'); second = result.current.sendMessage('two'); });
        expect(await second).toEqual({ sent: false });
        await act(async () => { finishImport('s-imported'); await first; });
        expect(store.importLegacy).toHaveBeenCalledTimes(1);
        expect(postTurn).toHaveBeenCalledTimes(1);
    });

    it('switching chats while a legacy chat is being copied does not hijack the new view', async () => {
        store.isLocalId.mockImplementation((id) => id === 's-legacy');
        store.getSession
            .mockResolvedValueOnce({ id: 's-legacy', messages: [], events: [], pins: [] })
            .mockResolvedValueOnce({ id: 's-other', messages: [], events: [], pins: [] });
        let finishImport;
        store.importLegacy.mockImplementationOnce(() => new Promise((resolve) => { finishImport = resolve; }));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.switchToSession('s-legacy'); });
        let sending;
        act(() => { sending = result.current.sendMessage('one'); });
        await act(async () => { await result.current.switchToSession('s-other'); });
        let out;
        await act(async () => { finishImport('s-imported'); out = await sending; });
        expect(out).toMatchObject({ sent: false, refused: true, text: 'one' });
        expect(result.current.activeSessionId).toBe('s-other');
        expect(postTurn).not.toHaveBeenCalled();
    });

    it('an imported chat shows in the sidebar even when its first turn is refused', async () => {
        store.isLocalId.mockImplementation((id) => id === 's-legacy');
        store.getSession.mockResolvedValueOnce({ id: 's-legacy', messages: [], events: [], pins: [] });
        postTurn.mockResolvedValue(refusal(409, { error: 'turn_in_progress', message: 'Busy.' }));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.switchToSession('s-legacy'); });
        const listReads = store.getRecentSessions.mock.calls.length;
        await act(async () => { await result.current.sendMessage('continue'); });
        expect(store.getRecentSessions.mock.calls.length).toBeGreaterThan(listReads);
        expect(result.current.activeSessionId).toBe('s-imported');
    });

    it('an error event keeps the partial text, toasts, and clears the read-aloud indicator', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('error')));
        const props = baseProps({ chatAutoTts: true });
        const { result } = renderHook(() => useChatEngine(props));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(result.current.messages[1]).toMatchObject({ status: 'error', content: 'Partial' });
        expect(props.showToast).toHaveBeenCalledWith('Chat failed: The model provider returned an error: out of memory', 5000);
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull());
    });

    it('a budget_exhausted error event toasts and re-reads the budget', async () => {
        const events = loadFixture('error').map((e) => (e.type === 'error'
            ? { ...e, code: 'budget_exhausted', message: 'Daily token budget exhausted.' } : e));
        postTurn.mockResolvedValue(ok(events));
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        // Reads of the models and budget only (the hook also asks about the helper and the profiles).
        const modelReads = () => apiFetch.mock.calls.filter(([, , path]) => path === MODELS_PATH).length;
        await waitFor(() => expect(modelReads()).toBe(1));   // the debounced first model read
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(props.showToast).toHaveBeenCalledWith('Daily inference budget exhausted.', 6000);
        expect(modelReads()).toBe(2);
        expect(result.current.messages[1]).toMatchObject({ status: 'error', content: 'Partial' });
    });
});

describe('useChatEngine — server-managed inference', () => {
    it.each(['ollama:m', 'cloud:x'])('ignores legacy inference preferences for %s', async (model) => {
        const models = [...MODELS, { id: 'cloud:x', provider: 'cloud', kind: 'openai', name: 'x', capabilities: {} }];
        apiFetch.mockResolvedValue({ ok: true, status: 200, json: async () => ({ models, budget: null }) });
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const props = baseProps({ selectedModel: model,
            inference: { think: 'high', numCtx: 8192, keepAlive: -1, numPredict: 256 } });
        const { result } = renderHook(() => useChatEngine(props));
        await waitFor(() => expect(result.current.availableModels).toEqual(models));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(postTurn.mock.calls[0][0].body).not.toHaveProperty('settings');
    });
});

describe('useChatEngine — reading a reply aloud loses nothing', () => {
    const REPLY = 'What to do:\n\n- Clean the lens\n- Oil the hinges\n\nNo. That is all.';
    const TEXTS = ['What to do:', 'Clean the lens.', 'Oil the hinges.', 'No.', 'That is all.'];
    const turnSaying = (text, size = 5) => {
        const events = loadFixture('plain');
        const at = events.findIndex((e) => e.type === 'text-delta');
        const deltas = text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')).map((delta) => ({ ...events[at], delta }));
        return ok([...events.slice(0, at), ...deltas, ...events.slice(at).filter((e) => e.type !== 'text-delta')]);
    };
    // The voice says every text as `blob:<text>`, except what `fails` answers for.
    const voice = (fails = () => null) => {
        const asked = [];
        const synthesizeText = vi.fn(async (text, { onRefused }) => {
            asked.push(text);
            const failure = fails(text, asked.filter((t) => t === text).length);
            await new Promise((resolve) => { setTimeout(resolve, 1); });   // no server answers at once
            if (failure?.status) onRefused?.(failure);
            return failure ? null : `blob:${text}`;
        });
        return { asked, synthesizeText };
    };
    const reading = async (over = {}, reply = REPLY) => {
        postTurn.mockResolvedValue(turnSaying(reply));
        const heard = [];
        const props = baseProps({ isLocalhost: true, playChatUrl: vi.fn(async (url) => { heard.push(url.slice(5)); }), ...over });
        const { result } = renderHook(() => useChatEngine(props));
        await act(async () => { await result.current.sendMessage('Hi'); });
        const readAloud = () => act(async () => { result.current.speakMessage(result.current.messages[1].id); });
        return { heard, props, result, readAloud };
    };
    beforeEach(() => { URL.revokeObjectURL = vi.fn(); });

    it.each([['streaming'], ['after-complete']])('read by itself (%s): every item and every short sentence', async (chatTtsMode) => {
        const { synthesizeText } = voice();
        const { heard, result } = await reading({ chatAutoTts: true, chatTtsMode, synthesizeText });
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull());
        expect(heard).toEqual(TEXTS);
    });

    it('read with the Read aloud button: the same', async () => {
        const { synthesizeText } = voice();
        const { heard, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull());
        expect(heard).toEqual(TEXTS);
    });

    it.each([['by itself', true], ['with the button', false]])('says which part sounds (%s), for the chat to follow', async (_, chatAutoTts) => {
        const { synthesizeText } = voice();
        const seen = [];
        const { result, readAloud } = await reading({ chatAutoTts, chatTtsMode: 'streaming', synthesizeText,
            playChatUrl: vi.fn(async () => { seen.push(nowSaying.get()); }) });
        if (!chatAutoTts) await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull());
        expect(new Set(seen).size).toBe(1);   // one reply, also after the server gave it its id
        expect(seen[0].parts).toEqual(TEXTS);
        expect(nowSaying.get()).toBeNull();
    });

    it('a part that failed once is asked for again, and is heard in its place', async () => {
        const { synthesizeText } = voice((text, time) => (text === 'Clean the lens.' && time === 1 ? { why: 'late' } : null));
        const { heard, props, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 4000 });
        expect(heard).toEqual(TEXTS);
        expect(props.showToast).not.toHaveBeenCalled();
    });

    it('a part the voice refuses is told, and the reading goes on', async () => {
        const { synthesizeText } = voice((text) => (text === 'Oil the hinges.' ? { status: 500, reason: null } : null));
        const { heard, props, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 4000 });
        expect(heard).toEqual(TEXTS.filter((t) => t !== 'Oil the hinges.'));
        expect(props.showToast).toHaveBeenCalledExactlyOnceWith('This part couldn\'t be read aloud: “Oil the hinges.”', 5000);
        expect(props.holdChat).not.toHaveBeenCalled();
    });

    it('a voice that is gone holds the reading there, and Resume goes on from that very part', async () => {
        let gone = true;
        const { synthesizeText } = voice((text) => (gone && text !== 'What to do:' ? { why: 'no answer' } : null));
        let resume;
        const holdChat = vi.fn(() => new Promise((resolve) => { resume = resolve; }));
        const { heard, props, result, readAloud } = await reading({ synthesizeText, holdChat });
        await readAloud();
        await waitFor(() => expect(holdChat).toHaveBeenCalledOnce(), { timeout: 4000 });
        expect(heard).toEqual(['What to do:']);
        expect(result.current.speakingMessageId).not.toBeNull();   // its Resume and Stop are there
        expect(props.showToast).toHaveBeenCalledExactlyOnceWith(
            "The voice didn't answer. Reading is paused: press Resume to try again.", 8000);
        gone = false;
        await act(async () => { resume(); });
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 4000 });
        expect(heard).toEqual(TEXTS);
    });

    it('a refusal for everything is asked once, and says the server\'s reason', async () => {
        const { asked, synthesizeText } = voice(() => ({ status: 403, reason: 'Reading aloud needs read-aloud access.' }));
        const holdChat = vi.fn(() => new Promise(() => {}));
        const { props, readAloud } = await reading({ synthesizeText, holdChat });
        await readAloud();
        await waitFor(() => expect(holdChat).toHaveBeenCalledOnce());
        expect(asked.filter((t) => t === 'What to do:')).toHaveLength(1);
        expect(props.showToast).toHaveBeenCalledExactlyOnceWith(
            'Reading aloud needs read-aloud access. Reading is paused: press Resume to try again.', 8000);
    });

    it('several parts in a row the voice can\'t say are told, one after the other, and never hold it up', async () => {
        const { synthesizeText } = voice((text) => (['Oil the hinges.', 'No.'].includes(text) ? { status: 500, reason: null } : null));
        const { heard, props, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 9000 });
        expect(heard).toEqual(['What to do:', 'Clean the lens.', 'That is all.']);
        expect(props.showToast.mock.calls.map(([m]) => m)).toEqual(
            [expect.stringContaining('“Oil the hinges.”'), expect.stringContaining('“No.”')]);
        expect(props.holdChat).not.toHaveBeenCalled();
    }, 12000);

    it('nor does the last part of the reply', async () => {
        const { synthesizeText } = voice((text) => (text === 'That is all.' ? { status: 500, reason: null } : null));
        const { heard, props, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 5000 });
        expect(heard).toEqual(TEXTS.slice(0, -1));
        expect(props.holdChat).not.toHaveBeenCalled();
    });

    it.each([[502, null], [503, "Google's quota for voices is used up for now"], [429, null], [500, null]])(
        'Resume while the server still answers %i loses nothing', async (status, reason) => {
            let down = true;
            const { synthesizeText } = voice((text) => (down && text !== 'What to do:' ? { status, reason } : null));
            const resumes = [];
            const holdChat = vi.fn(() => new Promise((resolve) => { resumes.push(resolve); }));
            const { heard, result, readAloud } = await reading({ synthesizeText, holdChat });
            await readAloud();
            for (const time of [1, 2]) {
                await waitFor(() => expect(holdChat).toHaveBeenCalledTimes(time), { timeout: 5000 });
                if (time === 2) down = false;
                await act(async () => { resumes.at(-1)(); });
            }
            await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 5000 });
            expect(heard).toEqual(TEXTS);
        }, 15000);

    it('a server that restarts is not the text\'s fault, though the next part has its sound already', async () => {
        const { synthesizeText } = voice((text, time) => (text === 'Clean the lens.' && time <= 2 ? { status: 502, reason: null } : null));
        const { heard, props, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        await waitFor(() => expect(result.current.speakingMessageId).toBeNull(), { timeout: 5000 });
        expect(props.holdChat).toHaveBeenCalledOnce();
        expect(heard).toEqual(TEXTS);
    });

    it('Stop ends the requests under way, and nothing is asked or told afterwards', async () => {
        const signals = [];
        const synthesizeText = vi.fn((_text, { signal }) => new Promise((resolve) => {
            signals.push(signal);
            signal.addEventListener('abort', () => resolve(null));
        }));
        const { props, result, readAloud } = await reading({ synthesizeText });
        await readAloud();
        expect(signals).toHaveLength(3);
        await act(async () => { result.current.stopSpeaking(); });
        expect(signals.every((s) => s.aborted)).toBe(true);
        await new Promise((resolve) => { setTimeout(resolve, 1200); });
        expect(synthesizeText).toHaveBeenCalledTimes(3);
        expect(props.showToast).not.toHaveBeenCalled();
        expect(props.holdChat).not.toHaveBeenCalled();
    });
});

describe('useChatEngine — models and reload', () => {
    it('keeps the model objects and the budget from /v1/inference/models', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await waitFor(() => expect(result.current.availableModels).toEqual(MODELS));
        expect(result.current.reachable).toBe(true);
    });

    it('distinguishes expired sessions, missing access and server failures from offline chat', async () => {
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        await waitFor(() => expect(result.current.reachable).toBe(true));
        const store = storeOpts.current;
        for (const status of [401, 403, 403, 503]) store.onBackendOffline({ status });
        expect(props.showToast.mock.calls.map(([message]) => message)).toEqual([
            'Your session expired. Please sign in again.',
            'Chat access is not enabled for your account.',
            'Chat request failed (HTTP 503). Please try again.',
        ]);
        store.onBackendOnline();
        store.onBackendOffline({ status: 503 });
        expect(props.showToast).toHaveBeenCalledTimes(4);
    });

    it('warns once per offline streak, and again after the server is back', async () => {
        const props = baseProps();
        const { result } = renderHook(() => useChatEngine(props));
        await waitFor(() => expect(result.current.reachable).toBe(true));
        const offlineToasts = () => props.showToast.mock.calls.filter(([m]) => /offline/i.test(m)).length;
        act(() => { storeOpts.current.onBackendOffline(); storeOpts.current.onBackendOffline(); });
        expect(offlineToasts()).toBe(1);
        expect(props.showToast).toHaveBeenCalledWith("Chat is offline — can't reach the server.", 4000);
        await act(async () => { await result.current.refreshModels(); });   // the server answers again
        act(() => { storeOpts.current.onBackendOffline(); });
        expect(offlineToasts()).toBe(2);
    });

    it('a poll tick still in flight when a new send starts does not wipe the local turn', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const remote = { id: 's-1', messages: [{ id: 'a1', role: 'assistant', content: 'Par', status: 'streaming' }], events: [], pins: [] };
        let finishTick;
        store.getSession
            .mockResolvedValueOnce(remote)
            .mockImplementationOnce(() => new Promise((resolve) => { finishTick = resolve; }));
        let finishTurn;
        postTurn.mockImplementation(() => new Promise((resolve) => { finishTurn = resolve; }));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.switchToSession('s-1'); });
        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });   // the tick is now awaiting the server
        expect(finishTick).toBeTypeOf('function');
        let sending;
        act(() => { sending = result.current.sendMessage('next'); });
        await act(async () => { finishTick(remote); });
        expect(result.current.messages.map((m) => m.content)).toContain('next');
        await act(async () => { finishTurn(ok(loadFixture('plain'))); await sending; });
    });

    it('polls a reloaded chat whose reply is still streaming until it settles', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        store.getSession
            .mockResolvedValueOnce({ id: 's-1', messages: [{ id: 'a1', role: 'assistant', content: 'Par', status: 'streaming' }], events: [], pins: [] })
            .mockResolvedValue({ id: 's-1', messages: [{ id: 'a1', role: 'assistant', content: 'Partial done', status: 'complete' }], events: [], pins: [] });
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.switchToSession('s-1'); });
        expect(result.current.messages[0].status).toBe('streaming');
        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
        expect(result.current.messages[0]).toMatchObject({ status: 'complete', content: 'Partial done' });
    });

    // Added beyond the brief (controller note 3): a connection that drops before
    // `finish`/[DONE] must not look complete — it stays 'streaming', and the
    // poll above re-reads the server until the saved reply settles.
    it('a stream cut before [DONE] stays streaming and is re-read from the server', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        const cut = loadFixture('plain').filter((e) => !['text-end', 'finish-step', 'finish'].includes(e.type));
        postTurn.mockResolvedValue({ ok: true, status: 200, clone() { return this; },
            body: bodyOf(cut.map((e) => `data: ${JSON.stringify(e)}\n\n`).join('')) });
        store.getSession.mockResolvedValue({ id: 'x', events: [], pins: [], messages: [
            { id: '<user-message-id>', role: 'user', content: 'Hi' },
            { id: '<message-id>', role: 'assistant', content: 'Hello there. And more.', status: 'complete' }] });
        const { result } = renderHook(() => useChatEngine(baseProps()));
        let out;
        await act(async () => { out = await result.current.sendMessage('Hi'); });
        expect(out).toEqual({ sent: true });
        expect(result.current.isStreaming).toBe(false);
        expect(result.current.messages[1]).toMatchObject({ id: '<message-id>', status: 'streaming', content: 'Hello there.' });
        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
        expect(result.current.messages[1]).toMatchObject({ status: 'complete', content: 'Hello there. And more.' });
    });
});

describe('useChatEngine — "Use this document" (v2.4 Task E)', () => {
    beforeEach(() => localStorage.clear());

    it('a chat with the document switched off sends no document, and keeps it off', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        act(() => result.current.docUse.setEnabled(false));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(postTurn.mock.calls[0][0].body.context.doc_id).toBeNull();
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        await act(async () => { await result.current.sendMessage('Again'); });
        expect(postTurn.mock.calls[1][0].body.context.doc_id).toBeNull();
        expect(result.current.docUse.enabled).toBe(false);
    });

    it('sends the open document by default', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(postTurn.mock.calls[0][0].body.context.doc_id).toBe('a'.repeat(64));
    });
});

describe('useChatEngine — chat scope (C2.1 Task 17)', () => {
    beforeEach(() => localStorage.clear());
    const DOC = 'a'.repeat(64);
    const Q3 = { id: 'p1', name: 'Q3 Audit' };
    const meta = (id, scopeProject) => ({ id, title: id, source: 'pg', messageCount: 0, updatedAt: 1, scopeProject });
    const record = (id, over = {}) => ({ id, messages: [], events: [], pins: [], ...over });
    const sendOk = async (result, text = 'Hi') => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        await act(async () => { await result.current.sendMessage(text); });
    };
    const lastContext = () => postTurn.mock.calls.at(-1)[0].body.context;
    // The server's own words for "no such project" (server/auth/authz.py PROJECT_NOT_FOUND).
    const PROJECT_GONE = refusal(404, { error: 'not_found', message: "This project doesn't exist or you don't have access." });
    const CHAT_GONE = refusal(404, { error: 'not_found', message: "This chat doesn't exist or you don't have access." });

    it('keeps selected projects for follow-ups and clears them on scope change', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        act(() => result.current.setScope({ kind: 'projects', projectIds: ['a', 'b'], projectFiles: { a: ['guide'] } }));
        for (const text of ['What does North require?', 'And South?']) {
            await sendOk(result, text);
            expect(lastContext()).toMatchObject({
                project_ids: ['a', 'b'], project_files: { a: ['guide'] }, project_id: null, doc_id: null,
            });
            expect(lastContext()).not.toHaveProperty('library');
        }
        act(() => result.current.setScope({ kind: 'none' }));
        await sendOk(result);
        expect(lastContext()).not.toHaveProperty('project_ids');
        expect(lastContext()).not.toHaveProperty('project_files');
    });

    it('keeps each chat\'s selected projects through other chats and a reload', async () => {
        const several = { kind: 'projects', projectIds: ['a', 'b'], projectNames: ['North', 'South'], projectFiles: { a: ['guide'] } };
        store.getSession.mockImplementation(async (id) => record(id, { scopeProject: null }));
        const { result, unmount } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        await act(async () => { await result.current.switchToSession('s1'); });
        act(() => result.current.setScope(several));
        await act(async () => { await result.current.switchToSession('s2'); });
        expect(result.current.scope).toEqual({ kind: 'document' });   // the other chat doesn't inherit it
        await act(async () => { await result.current.switchToSession('s1'); });
        expect(result.current.scope).toEqual(several);
        await sendOk(result);
        expect(lastContext()).toMatchObject({ project_ids: ['a', 'b'], project_files: { a: ['guide'] } });

        unmount();
        const again = renderHook(() => useChatEngine(baseProps({ userId: 'u1' }))).result;
        await act(async () => { await again.current.switchToSession('s1'); });
        expect(again.current.scope).toEqual(several);
        const other = renderHook(() => useChatEngine(baseProps({ userId: 'u2' }))).result;
        await act(async () => { await other.current.switchToSession('s1'); });
        expect(other.current.scope).toEqual({ kind: 'document' });    // nor does the next person on this browser

        act(() => again.current.setScope({ kind: 'none' }));
        await act(async () => { await again.current.switchToSession('s2'); });
        await act(async () => { await again.current.switchToSession('s1'); });
        expect(again.current.scope).toEqual({ kind: 'none' });
    });

    it('a new chat keeps its selected projects once it is saved', async () => {
        store.getSession.mockImplementation(async (id) => record(id, { scopeProject: null }));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        act(() => result.current.setScope({ kind: 'projects', projectIds: ['a', 'b'] }));
        await sendOk(result);
        const id = result.current.activeSessionId;
        act(() => result.current.newSession());
        expect(result.current.scope).toEqual({ kind: 'document' });
        await act(async () => { await result.current.switchToSession(id); });
        expect(result.current.scope).toEqual({ kind: 'projects', projectIds: ['a', 'b'] });
    });

    it('deleting a chat forgets the projects saved for it, and only those', async () => {
        store.getSession.mockImplementation(async (id) => record(id, { scopeProject: null }));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        for (const id of ['s1', 's2']) {
            await act(async () => { await result.current.switchToSession(id); });
            act(() => result.current.setScope({ kind: 'projects', projectIds: ['a', id], projectNames: ['North', id] }));
        }
        store.deleteSession.mockResolvedValueOnce(false);   // refused: the chat is still there, and so is its choice
        await act(async () => { await result.current.deleteSession('s1'); });
        expect(Object.keys(JSON.parse(localStorage.getItem('neural-pdf-chatProjects@u1')))).toEqual(['s1', 's2']);
        await act(async () => { await result.current.deleteSession('s1'); });
        expect(Object.keys(JSON.parse(localStorage.getItem('neural-pdf-chatProjects@u1')))).toEqual(['s2']);
    });

    it('a project the server has for the chat wins over a selection saved here', async () => {
        store.getSession.mockImplementation(async (id) => record(id, { scopeProject: null }));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        await act(async () => { await result.current.switchToSession('s1'); });
        act(() => result.current.setScope({ kind: 'projects', projectIds: ['a', 'b'] }));
        store.getSession.mockImplementation(async (id) => record(id, { scopeProject: Q3 }));   // chosen on another device
        await act(async () => { await result.current.switchToSession('s1'); });
        expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
    });

    it('requires an explicit library choice and clears it when leaving that scope', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        act(() => result.current.setScope({ kind: 'library' }));
        await sendOk(result);
        expect(lastContext()).toMatchObject({ library: true, project_id: null, doc_id: null });
        expect(result.current.scope.kind).toBe('library');
        act(() => result.current.setScope({ kind: 'none' }));
        await sendOk(result);
        expect(lastContext()).not.toHaveProperty('library');
    });

    it('sends project_id and the open doc in project scope', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        act(() => result.current.startProjectChat(Q3));
        expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
        await sendOk(result);
        expect(lastContext()).toMatchObject({ project_id: 'p1', doc_id: DOC });
    });

    it('sends project_id null and no doc when the scope is none', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        act(() => result.current.setScope({ kind: 'none' }));
        expect(result.current.scope).toEqual({ kind: 'none' });
        await sendOk(result);
        expect(lastContext()).toMatchObject({ project_id: null, doc_id: null });
    });

    it('sends the open doc and project_id null in document scope', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        await sendOk(result);
        expect(lastContext()).toMatchObject({ project_id: null, doc_id: DOC });
    });

    it('a 404 in project scope clears the scope and warns', async () => {
        postTurn.mockResolvedValue(PROJECT_GONE);
        const props = baseProps({ userId: 'u1' });
        const { result } = renderHook(() => useChatEngine(props));
        act(() => result.current.startProjectChat(Q3));
        const listReads = store.getRecentSessions.mock.calls.length;
        let out;
        await act(async () => { out = await result.current.sendMessage('Hi'); });
        expect(props.showToast).toHaveBeenCalledWith("This project doesn't exist or you don't have access.", 5000);
        expect(result.current.scope).toEqual({ kind: 'none' });
        expect(out).toMatchObject({ sent: false, refused: true, text: 'Hi' });
        expect(store.getRecentSessions.mock.calls.length).toBeGreaterThan(listReads);
        // The next send goes out as a general chat.
        await sendOk(result, 'Again');
        expect(lastContext()).toMatchObject({ project_id: null, doc_id: null });
    });

    it('a 404 in an existing project chat clears that chat\'s scope for good, before the list is re-read', async () => {
        store.getRecentSessions.mockResolvedValue([meta('s1', Q3)]);
        store.getSession.mockResolvedValue(record('s1'));
        const props = baseProps({ userId: 'u1' });
        const { result } = renderHook(() => useChatEngine(props));
        await waitFor(() => expect(result.current.sessions).toHaveLength(1));
        await act(async () => { await result.current.switchToSession('s1'); });
        expect(result.current.scope.kind).toBe('project');
        postTurn.mockResolvedValue(PROJECT_GONE);
        // The refreshed list is slow: the scope must not wait for it. (The list still says "project" meanwhile.)
        let listArrives;
        store.getRecentSessions.mockImplementation(() => new Promise((resolve) => { listArrives = resolve; }));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(props.showToast).toHaveBeenCalledWith("This project doesn't exist or you don't have access.", 5000);
        expect(result.current.scope).toEqual({ kind: 'none' });
        expect(result.current.activeSessionId).toBe('s1');
        // When the list does arrive, the server has cleared the scope: still none.
        await act(async () => { listArrives([meta('s1', null)]); });
        expect(result.current.scope).toEqual({ kind: 'none' });
        // And the next turn is a general chat.
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        await act(async () => { await result.current.sendMessage('Again'); });
        expect(lastContext()).toMatchObject({ project_id: null, doc_id: null });
    });

    it('a 404 that is not about the project keeps the project scope and shows the usual error', async () => {
        postTurn.mockResolvedValue(CHAT_GONE);
        const props = baseProps({ userId: 'u1' });
        const { result } = renderHook(() => useChatEngine(props));
        act(() => result.current.startProjectChat(Q3));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(props.showToast).toHaveBeenCalledWith("This chat doesn't exist or you don't have access.", 5000);
        expect(props.showToast).not.toHaveBeenCalledWith("This project doesn't exist or you don't have access.", 5000);
        expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });   // the pending project is kept
    });

    it('a refused first message keeps the selected projects for the new chat, and stores nothing for a chat that never was', async () => {
        postTurn.mockResolvedValue(refusal(422, { error: 'model_not_allowed', message: "This model isn't available." }));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        const several = { kind: 'projects', projectIds: ['a', 'b'], projectNames: ['North', 'South'] };
        act(() => result.current.setScope(several));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(result.current.activeSessionId).toBeNull();
        expect(result.current.scope).toEqual(several);
        expect(JSON.parse(localStorage.getItem('neural-pdf-chatProjects@u1') || '{}')).toEqual({});
    });

    it('a 404 for one of several projects gives the message back and keeps the choice, to be adjusted in the picker', async () => {
        const message = 'A selected project is unavailable. Choose projects again.';
        postTurn.mockResolvedValue(refusal(404, { error: 'not_found', message }));
        store.getSession.mockImplementation(async (id) => record(id, { scopeProject: null }));
        const showToast = vi.fn();
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1', showToast })));
        await act(async () => { await result.current.switchToSession('s1'); });
        const several = { kind: 'projects', projectIds: ['a', 'b'], projectNames: ['North', 'South'] };
        act(() => result.current.setScope(several));
        let sent;
        await act(async () => { sent = await result.current.sendMessage('Hi'); });
        expect(sent).toMatchObject({ sent: false });
        expect(showToast).toHaveBeenCalledWith(expect.stringContaining(message), expect.anything());
        expect(result.current.scope).toEqual(several);
    });

    it('a 404 with no readable body is not taken for a missing project', async () => {
        postTurn.mockResolvedValue({ ok: false, status: 404, json: async () => { throw new Error('not json'); }, clone() { return this; } });
        const props = baseProps({ userId: 'u1' });
        const { result } = renderHook(() => useChatEngine(props));
        act(() => result.current.startProjectChat(Q3));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(props.showToast).not.toHaveBeenCalledWith("This project doesn't exist or you don't have access.", 5000);
        expect(result.current.scope.kind).toBe('project');
    });

    it('a 404 without a project scope keeps the chat notice', async () => {
        postTurn.mockResolvedValue(refusal(404, { error: 'not_found', message: 'Gone.' }));
        const props = baseProps({ userId: 'u1' });
        const { result } = renderHook(() => useChatEngine(props));
        await act(async () => { await result.current.sendMessage('Hi'); });
        expect(props.showToast).toHaveBeenCalledWith("This chat doesn't exist or you don't have access.", 5000);
    });

    describe('new chats', () => {
        it('start in document scope with a document open', () => {
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            expect(result.current.scope).toEqual({ kind: 'document' });
        });

        it('start in none scope with no document open', () => {
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1', currentDocId: null })));
            expect(result.current.scope).toEqual({ kind: 'none' });
        });

        it('hold a picked project until the first message, then keep it', async () => {
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            act(() => result.current.setScope({ kind: 'project', project: Q3 }));
            expect(result.current.activeSessionId).toBeNull();
            expect(result.current.scope.kind).toBe('project');
            await sendOk(result);
            expect(lastContext().project_id).toBe('p1');
            expect(result.current.activeSessionId).toMatch(/^s-/);
            expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
            await sendOk(result, 'Again');
            expect(lastContext().project_id).toBe('p1');
        });

        it('startProjectChat starts a fresh chat, whatever was open', async () => {
            store.getSession.mockResolvedValue(record('s1', { messages: [{ id: 'm', role: 'user', content: 'old' }] }));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            await act(async () => { await result.current.switchToSession('s1'); });
            expect(result.current.messages).toHaveLength(1);
            act(() => result.current.startProjectChat(Q3));
            expect(result.current.activeSessionId).toBeNull();
            expect(result.current.messages).toEqual([]);
            expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
        });

        it('a refused first send keeps the project the person picked', async () => {
            postTurn.mockResolvedValue(refusal(409, { error: 'turn_in_progress', message: 'Busy.' }));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            act(() => result.current.startProjectChat(Q3));
            await act(async () => { await result.current.sendMessage('Hi'); });
            expect(result.current.activeSessionId).toBeNull();
            expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
        });

        it('a refused first send keeps "no document"', async () => {
            postTurn.mockResolvedValue(refusal(409, { error: 'turn_in_progress', message: 'Busy.' }));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            act(() => result.current.setScope({ kind: 'none' }));
            await act(async () => { await result.current.sendMessage('Hi'); });
            expect(result.current.scope).toEqual({ kind: 'none' });
        });

        it('a new chat does not inherit the last chat\'s project', async () => {
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            act(() => result.current.startProjectChat(Q3));
            await sendOk(result);
            act(() => result.current.newSession());
            expect(result.current.scope).toEqual({ kind: 'document' });
        });
    });

    describe('saved chats', () => {
        it('show their own stored scope as the person switches between them', async () => {
            store.getRecentSessions.mockResolvedValue([meta('s1', Q3), meta('s2', null)]);
            store.getSession.mockImplementation(async (id) => record(id));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            await waitFor(() => expect(result.current.sessions).toHaveLength(2));
            await act(async () => { await result.current.switchToSession('s1'); });
            expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
            await act(async () => { await result.current.switchToSession('s2'); });
            expect(result.current.scope).toEqual({ kind: 'document' });
            await act(async () => { await result.current.switchToSession('s1'); });
            expect(result.current.scope.kind).toBe('project');
        });

        it('read the stored scope from the opened chat when the list has none yet', async () => {
            store.getSession.mockResolvedValue(record('s1', { scopeProject: Q3 }));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            await act(async () => { await result.current.switchToSession('s1'); });
            expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
            await sendOk(result);
            expect(lastContext().project_id).toBe('p1');
        });

        it('keep sending the project of a chat the person can no longer see, and let the server clear it', async () => {
            const gone = { id: 'p1', name: null };
            store.getRecentSessions.mockResolvedValue([meta('s1', gone)]);
            store.getSession.mockResolvedValue(record('s1'));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            await waitFor(() => expect(result.current.sessions).toHaveLength(1));
            await act(async () => { await result.current.switchToSession('s1'); });
            expect(result.current.scope).toEqual({ kind: 'project', project: gone });
            await sendOk(result);
            expect(lastContext().project_id).toBe('p1');
        });

        it('send project_id null after the person leaves the project scope', async () => {
            store.getRecentSessions.mockResolvedValue([meta('s1', Q3)]);
            store.getSession.mockResolvedValue(record('s1'));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            await waitFor(() => expect(result.current.sessions).toHaveLength(1));
            await act(async () => { await result.current.switchToSession('s1'); });
            act(() => result.current.setScope({ kind: 'document' }));
            expect(result.current.scope).toEqual({ kind: 'document' });
            await sendOk(result);
            expect(lastContext()).toMatchObject({ project_id: null, doc_id: DOC });
        });

        it('switch an existing chat to a project', async () => {
            store.getRecentSessions.mockResolvedValue([meta('s1', null)]);
            store.getSession.mockResolvedValue(record('s1'));
            const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
            await act(async () => { await result.current.switchToSession('s1'); });
            act(() => result.current.setScope({ kind: 'project', project: Q3 }));
            await sendOk(result);
            expect(postTurn.mock.calls[0][0].sessionId).toBe('s1');
            expect(lastContext().project_id).toBe('p1');
        });
    });

    it('a chat forked from a browser-only chat keeps the parent\'s project', async () => {
        store.isLocalId.mockImplementation((id) => id === 's-legacy');
        store.getSession.mockResolvedValue(record('s-legacy'));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        await act(async () => { await result.current.switchToSession('s-legacy'); });
        act(() => result.current.setScope({ kind: 'project', project: Q3 }));
        await sendOk(result, 'continue');
        expect(postTurn.mock.calls[0][0].sessionId).toBe('s-imported');
        expect(lastContext().project_id).toBe('p1');
        expect(result.current.activeSessionId).toBe('s-imported');
        expect(result.current.scope).toEqual({ kind: 'project', project: Q3 });
    });

    it('a chat forked from a browser-only chat keeps "no document"', async () => {
        store.isLocalId.mockImplementation((id) => id === 's-legacy');
        store.getSession.mockResolvedValue(record('s-legacy'));
        const { result } = renderHook(() => useChatEngine(baseProps({ userId: 'u1' })));
        await act(async () => { await result.current.switchToSession('s-legacy'); });
        act(() => result.current.setScope({ kind: 'none' }));
        await sendOk(result, 'continue');
        expect(lastContext()).toMatchObject({ project_id: null, doc_id: null });
        expect(result.current.scope).toEqual({ kind: 'none' });
    });
});

describe('useChatEngine — an approved web search (C2.1 Task 18)', () => {
    const lastContext = () => postTurn.mock.calls.at(-1)[0].body.context;
    const send = async (result, ...args) => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        await act(async () => { await result.current.sendMessage(...args); });
    };

    it('options.web becomes context.web', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await send(result, 'Search the web for: zephyr release', [], { web: { query: 'zephyr release' } });
        expect(lastContext().web).toEqual({ query: 'zephyr release' });
        // The visible message is what the user sees; the query rides in the context only.
        expect(postTurn.mock.calls[0][0].body.message.content).toBe('Search the web for: zephyr release');
        // The scope still goes along with it.
        expect(lastContext()).toMatchObject({ doc_id: 'a'.repeat(64), project_id: null });
    });

    it('is for that turn only: the next turn carries no web', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await send(result, 'Search the web for: zephyr release', [], { web: { query: 'zephyr release' } });
        await send(result, 'And what else?');
        expect(lastContext()).not.toHaveProperty('web');
    });

    it('a turn with no options, or options without a query, carries no web', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await send(result, 'Hi');
        expect(lastContext()).not.toHaveProperty('web');
        await send(result, 'Hi', [], {});
        expect(lastContext()).not.toHaveProperty('web');
        await send(result, 'Hi', [], { web: { query: '   ' } });
        expect(lastContext()).not.toHaveProperty('web');
        await send(result, 'Hi', [], { web: null });
        expect(lastContext()).not.toHaveProperty('web');
    });

    it('sends the query trimmed, and nothing else in web (the server refuses extra fields)', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await send(result, 'Search the web for: x', [], { web: { query: '  zephyr release  ', extra: 1 } });
        expect(lastContext().web).toStrictEqual({ query: 'zephyr release' });
    });
});

describe('useChatEngine — text attachments', () => {
    const stagedText = (over = {}) => ({
        id: 't1', kind: 'text', name: '.env', mimeType: 'text/plain', size: 9,
        originalText: 'A=secret\n', maskedText: 'A=<masked, 6 chars>\n', masked: 1, sendReal: false, ...over,
    });

    it('sends the masked text, masked:true and the sent size; the message keeps metadata only', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.sendMessage('what is this?', [stagedText()]); });
        const wire = postTurn.mock.calls[0][0].body.message.attachments;
        expect(wire).toEqual([{
            id: 't1', kind: 'text', mime: 'text/plain', name: '.env', size: 20, masked: true, real_values: false,
            base64: btoa('A=<masked, 6 chars>\n'),
        }]);
        const json = JSON.stringify(result.current.messages);
        expect(json).not.toContain('secret');
        expect(json).not.toContain('<masked');
        expect(json).not.toContain('base64');
        expect(result.current.messages[0].attachments[0]).toEqual({
            id: 't1', kind: 'text', name: '.env', mimeType: 'text/plain', size: 20, masked: true, real_values: false,
        });
    });

    it('sends the original with masked:false and real_values:true once the person chose real values', async () => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => { await result.current.sendMessage('q', [stagedText({ sendReal: true })]); });
        const [a] = postTurn.mock.calls[0][0].body.message.attachments;
        expect(a).toMatchObject({ masked: false, real_values: true, size: 9, base64: btoa('A=secret\n') });
        expect(JSON.stringify(result.current.messages)).not.toContain('secret');
    });

    it('does not mutate the staged object, so a refused send can put it back whole', async () => {
        postTurn.mockResolvedValue(refusal(409, { error: 'turn_in_progress', message: 'busy' }));
        const att = stagedText();
        const copy = JSON.parse(JSON.stringify(att));
        const { result } = renderHook(() => useChatEngine(baseProps()));
        let out;
        await act(async () => { out = await result.current.sendMessage('q', [att]); });
        expect(out.refused).toBe(true);
        expect(att).toEqual(copy);
        expect(out.attachments[0]).toBe(att);
    });
});

describe('useChatEngine — a diagram fix (rich markdown Task 11)', () => {
    const lastBody = () => postTurn.mock.calls.at(-1)[0].body;
    const send = async (result, ...args) => {
        postTurn.mockResolvedValue(ok(loadFixture('plain')));
        await act(async () => { await result.current.sendMessage(...args); });
    };

    it('options.diagramFix becomes context.diagram_fix, and the visible text stays short', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await send(result, 'Fix it.', [], { diagramFix: { source: 'flowchart TD\nA-->', error: 'Parse error' } });
        expect(lastBody().context.diagram_fix).toEqual({ source: 'flowchart TD\nA-->', error: 'Parse error' });
        expect(lastBody().message.content).toBe('Fix it.');
    });

    it('is for that turn only', async () => {
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await send(result, 'Fix it.', [], { diagramFix: { source: 'x', error: 'e' } });
        await send(result, 'Thanks');
        expect(lastBody().context).not.toHaveProperty('diagram_fix');
    });
});

describe('background reply recovery', () => {
    const original = [{ id: 'u1', role: 'user', content: '', attachments: [{ kind: 'image', name: 'pic.png' }] },
        { id: 'a1', role: 'assistant', content: 'Partial', status: 'aborted' }];

    it('retries a stored attachment-only prompt without duplicating it or losing it on refusal', async () => {
        store.getSession.mockResolvedValue({ id: 's-1', messages: original });
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => result.current.switchToSession('s-1'));
        postTurn.mockResolvedValueOnce(refusal(409, { error: 'retry_unavailable' }));
        await act(async () => result.current.sendMessage('', [], { retryOf: 'a1' }));
        expect(result.current.messages).toEqual(original);
        postTurn.mockResolvedValueOnce(ok(loadFixture('plain')));
        await act(async () => result.current.sendMessage('', [], { retryOf: 'a1' }));
        expect(postTurn.mock.calls[1][0].body).toMatchObject({ background: true, retry_of: 'a1', message: {} });
        expect(result.current.messages).toHaveLength(2);
        expect(result.current.messages[0].attachments).toEqual(original[0].attachments);
        expect(result.current.messages[1].status).toBe('complete');
    });

    it('detaches on switching chats and a late failure cannot overwrite the new chat', async () => {
        let rejectOld;
        postTurn.mockImplementationOnce(() => new Promise((_, reject) => { rejectOld = reject; }));
        store.getSession.mockResolvedValue({ id: 's-other', messages: original });
        const { result } = renderHook(() => useChatEngine(baseProps()));
        let first;
        act(() => { first = result.current.sendMessage('Old chat'); });
        const request = postTurn.mock.calls[0][0];
        expect(request.body.background).toBe(true);
        await act(async () => result.current.switchToSession('s-other'));
        expect(request.signal.aborted).toBe(true);
        expect(request.signal.reason).not.toBe('stop');
        await act(async () => {
            rejectOld(new DOMException('Detached', 'AbortError'));
            await first;
        });
        expect(result.current.messages).toEqual(original);
        expect(result.current.isStreaming).toBe(false);
    });

    it('stops the exact streaming reply on reopening', async () => {
        store.getSession.mockResolvedValue({ id: 's-1', messages: [{ id: 'a1', role: 'assistant', status: 'streaming' }] });
        const { result } = renderHook(() => useChatEngine(baseProps()));
        await act(async () => result.current.switchToSession('s-1'));
        act(() => result.current.stopStream());
        expect(apiFetch).toHaveBeenCalledWith('', '8000', '/v1/chat/sessions/s-1/turns/a1/stop', { method: 'POST' });
    });
});

it('steers a reopened reply after its partial text is saved, preserving the original turn', async () => {
    const original = [{ id: 'u1', role: 'user', content: 'Question' },
        { id: 'a1', role: 'assistant', status: 'streaming', content: 'Partial' }];
    store.getSession.mockResolvedValue({ id: 's1', messages: original });
    postTurn.mockResolvedValueOnce(ok(loadFixture('plain')));
    const { result } = renderHook(() => useChatEngine(baseProps()));
    await act(async () => result.current.switchToSession('s1'));
    act(() => result.current.followUp.queue('Use Tamil', true));
    expect(apiFetch).toHaveBeenCalledWith('', '8000', '/v1/chat/sessions/s1/turns/a1/stop', { method: 'POST' });
    expect(postTurn).not.toHaveBeenCalled();
    store.getSession.mockResolvedValue({ id: 's1', messages: [original[0], { ...original[1], status: 'aborted' }] });
    await act(async () => result.current.switchToSession('s1'));
    await waitFor(() => expect(postTurn).toHaveBeenCalledTimes(1));
    expect(postTurn.mock.calls[0][0]).toMatchObject({ sessionId: 's1', body: { message: { content: 'Use Tamil' } } });
    expect(result.current.messages[1].content).toBe('Partial');
    expect(result.current.messages[2].content).toBe('Use Tamil');
});

it('waits for sign-in before requesting models and loads them after login', async () => {
    vi.useFakeTimers();
    const { result, rerender } = renderHook((props) => useChatEngine(props), {
        initialProps: baseProps({ authReady: false }),
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    const requests = () => apiFetch.mock.calls.filter((call) => call[2] === MODELS_PATH);
    expect(requests()).toHaveLength(0);
    rerender(baseProps({ authReady: true }));
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(requests()).toHaveLength(1);
    expect(result.current.availableModels).toEqual(MODELS);
});
