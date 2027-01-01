import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../utils/apiFetch';
import { useTtsEngine } from './useTtsEngine';
import { sentencePieces } from '../lib/speech/pieces';

// The reader's narration loop continues from a sentence's "ended" event. Anything that stops the audio another
// way (Skip, a page turned by hand) or leaves the loop nothing to play (a page with no sentences) used to end
// the narration silently, with the Pause button still showing.
describe('the narration loop keeps going', () => {
    const saved = { speech: window.speechSynthesis, create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    const pausedDesc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'paused');
    let playing;      // the audio elements that are audibly playing
    let plays;        // how many times play() was called
    let spoken;       // utterances handed to the browser voice
    let failSynth;

    beforeEach(() => {
        playing = new Set();
        plays = 0;
        spoken = [];
        failSynth = false;
        globalThis.SpeechSynthesisUtterance = function Utterance(text) { this.text = text; };
        window.speechSynthesis = { speaking: false, cancel: vi.fn(), speak: vi.fn((u) => spoken.push(u.text)) };
        let n = 0;
        URL.createObjectURL = vi.fn(() => `blob:test/${++n}`);
        URL.revokeObjectURL = vi.fn();
        Object.defineProperty(HTMLMediaElement.prototype, 'paused', { configurable: true, get() { return !playing.has(this); } });
        vi.spyOn(HTMLMediaElement.prototype, 'play').mockImplementation(function play() {
            plays += 1;
            playing.add(this);
            return Promise.resolve();
        });
        vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(function pause() { playing.delete(this); });
        apiFetch.mockImplementation(async () => {
            if (failSynth) throw new Error('down');
            return { ok: true, json: async () => ({ audio_base64: 'UklGRg==' }) };
        });
    });
    afterEach(() => {
        vi.useRealTimers();
        vi.restoreAllMocks();
        Object.defineProperty(HTMLMediaElement.prototype, 'paused', pausedDesc);
        window.speechSynthesis = saved.speech;
        URL.createObjectURL = saved.create;
        URL.revokeObjectURL = saved.revoke;
    });

    // The parent's state, as App holds it: the sentence index and the page.
    const start = (over = {}) => {
        const state = { index: -1, page: 1 };
        const playbackIndexRef = { current: -1 };
        const setCurrentSentenceIndex = vi.fn((v) => {
            state.index = typeof v === 'function' ? v(state.index) : v;
            playbackIndexRef.current = state.index;      // usePdfEngine's sync effect
        });
        const setCurrentPage = vi.fn((v) => { state.page = typeof v === 'function' ? v(state.page) : v; });
        const setStatus = vi.fn();
        const showToast = vi.fn();
        const props = (more = {}) => ({
            textItems: ['One.', 'Two.', 'Three.'], textItemsPage: 1, currentSentenceIndex: state.index,
            setCurrentSentenceIndex, playbackIndexRef, currentPage: 1, setCurrentPage, numPages: 3,
            selectedVoice: 'v', playbackSpeed: 1, isLocalhost: true, volume: 1, apiHost: '', apiPort: '',
            requestTimeout: 30, unlimitedBatchTimeout: false, backendAvailable: true, pdfFileName: 'a.pdf',
            setStatus, showToast, ...over, ...more,
        });
        const hook = renderHook((p) => useTtsEngine(p), { initialProps: props() });
        return { ...hook, props, state, setCurrentPage, setStatus, showToast, setCurrentSentenceIndex };
    };
    const play = async (h) => {
        act(() => { h.result.current.setIsPlaying(true); });
        await waitFor(() => expect(plays).toBe(1));
        expect(h.state.index).toBe(0);
    };

    it('starts at the saved sentence when reopening a document', async () => {
        const h = start({ currentSentenceIndex: 1, playbackIndexRef: { current: 1 } });
        act(() => h.result.current.handlePlayPause());
        await waitFor(() => expect(plays).toBe(1));
        expect(h.state.index).toBe(1);
    });

    it('preserves the restored sentence when a new document replaces active narration', async () => {
        const h = start({ docLoadId: 1 });
        await play(h);
        h.setCurrentSentenceIndex.mockClear();
        h.rerender(h.props({ docLoadId: 2, currentPage: 2, currentSentenceIndex: 1 }));
        act(() => h.result.current.pauseNarration());
        expect(h.setCurrentSentenceIndex).not.toHaveBeenCalled();
    });

    it('replaces the sleep deadline and resumes the same clip after expiry', async () => {
        const h = start();
        await play(h);
        const [clip] = playing;
        clip.currentTime = 2;
        vi.useFakeTimers();
        act(() => h.result.current.sleepTimer.setMinutes(15));
        act(() => h.result.current.sleepTimer.setMinutes(30));
        act(() => vi.advanceTimersByTime(15 * 60000));
        expect(playing.has(clip)).toBe(true);
        act(() => vi.advanceTimersByTime(15 * 60000));
        expect(playing.size).toBe(0);
        expect(h.result.current.narrationHeld).toBe(true);
        expect(h.result.current.sleepTimer.endsAt).toBeUndefined();
        act(() => h.result.current.handlePlayPause());
        expect(playing.has(clip)).toBe(true);
        expect(clip.currentTime).toBe(2);
    });

    it('leaves a manual pause alone when the sleep timer expires', async () => {
        const h = start();
        await play(h);
        vi.useFakeTimers();
        act(() => h.result.current.sleepTimer.setMinutes(15));
        act(() => h.result.current.handlePlayPause());
        window.speechSynthesis.cancel.mockClear();
        act(() => vi.advanceTimersByTime(15 * 60000));
        expect(plays).toBe(1);
        expect(window.speechSynthesis.cancel).not.toHaveBeenCalled();
        expect(h.result.current.sleepTimer.endsAt).toBeUndefined();
    });

    it.each(['stopPlayback', 'pauseNarration', 'off'])('clears the timer on %s', action => {
        const h = start();
        act(() => h.result.current.sleepTimer.setMinutes(15));
        act(() => action === 'off' ? h.result.current.sleepTimer.setMinutes(0) : h.result.current[action]());
        expect(h.result.current.sleepTimer.endsAt).toBeUndefined();
    });

    it('holds a native interruption at the same playhead until the reader resumes', async () => {
        const h = start();
        await play(h);
        const [clip] = playing;
        clip.currentTime = 1.25;
        act(() => {
            clip.pause();
            clip.dispatchEvent(new Event('pause'));
        });
        expect(h.result.current.isPlaying).toBe(false);
        expect(h.result.current.narrationHeld).toBe(true);
        act(() => h.result.current.handlePlayPause());
        await waitFor(() => expect(playing.has(clip)).toBe(true));
        expect(clip.currentTime).toBe(1.25);
        expect(h.state.index).toBe(0);
        act(() => clip.dispatchEvent(new Event('pause')));
        expect(h.result.current.isPlaying).toBe(true);
    });

    it('retains the first sentence if the browser blocks playback', async () => {
        HTMLMediaElement.prototype.play.mockRejectedValueOnce(new DOMException('Blocked', 'NotAllowedError'));
        const h = start();
        act(() => h.result.current.handlePlayPause());
        await waitFor(() => expect(h.result.current.isPlaying).toBe(false));
        expect(h.result.current.narrationHeld).toBe(true);
        act(() => h.result.current.handlePlayPause());
        await waitFor(() => expect(plays).toBe(1));
        expect(h.state.index).toBe(0);
    });

    it('Skip plays the next sentence', async () => {
        const h = await (async () => { const x = start(); await play(x); return x; })();
        h.rerender(h.props({ currentSentenceIndex: 0 }));
        act(() => { h.result.current.skipToNextSentence(); });
        await waitFor(() => expect(plays).toBe(2));
        expect(h.state.index).toBe(1);
        expect(h.result.current.isPlaying).toBe(true);
    });

    it('Skip on the last sentence of the page changes nothing', async () => {
        const h = start({ textItems: ['Only.'] });
        await play(h);
        h.rerender(h.props({ textItems: ['Only.'], currentSentenceIndex: 0 }));
        act(() => { h.result.current.skipToNextSentence(); });
        await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
        expect(plays).toBe(1);
        expect(playing.size).toBe(1);          // still reading it
    });

    it('a page turned by hand stops the old page and reads the new one from its top', async () => {
        const h = start();
        await play(h);
        // The page changes under a sentence that is still audible; its text is cleared, then arrives.
        h.rerender(h.props({ currentPage: 2, textItems: [], textItemsPage: null, currentSentenceIndex: 0 }));
        expect(playing.size).toBe(0);
        h.rerender(h.props({ currentPage: 2, textItems: ['New one.', 'New two.'], textItemsPage: 2, currentSentenceIndex: -1 }));
        await waitFor(() => expect(plays).toBe(2));
        expect(h.state.index).toBe(0);
        const texts = apiFetch.mock.calls.map(([, , , init]) => JSON.parse(init.body).text);
        expect(texts).toContain('New one.');
    });

    it('a page with nothing to read is passed over', async () => {
        const h = start();
        await play(h);
        h.rerender(h.props({ currentPage: 2, textItems: [], textItemsPage: null, currentSentenceIndex: -1 }));
        expect(h.setCurrentPage).not.toHaveBeenCalled();           // still loading: wait
        h.rerender(h.props({ currentPage: 2, textItems: [], textItemsPage: 2, currentSentenceIndex: -1 }));
        await waitFor(() => expect(h.setCurrentPage).toHaveBeenCalled());
        h.state.page = 2;
        h.setCurrentPage.mock.calls.forEach(([v]) => { if (typeof v === 'function') h.state.page = v(2); });
        expect(h.state.page).toBe(3);
        expect(h.result.current.isPlaying).toBe(true);
    });

    it('paging backwards onto a page with nothing to read keeps going backwards', async () => {
        const h = start({ currentPage: 3 });
        await play(h);
        h.rerender(h.props({ currentPage: 2, textItems: [], textItemsPage: 2, currentSentenceIndex: -1 }));
        await waitFor(() => expect(h.setCurrentPage).toHaveBeenCalled());
        const [update] = h.setCurrentPage.mock.calls.at(-1);
        expect(update(2)).toBe(1);
    });

    it('a page that holds only lines counts as one with nothing to read, in both directions', async () => {
        const h = start({ currentPage: 3 });
        await play(h);
        h.rerender(h.props({ currentPage: 2, textItems: ['____________'], textItemsPage: 2, currentSentenceIndex: -1 }));
        await waitFor(() => expect(h.setCurrentPage).toHaveBeenCalled());
        expect(h.setCurrentPage.mock.calls.at(-1)[0](2)).toBe(1);
    });

    it('an empty last page ends the document instead of hanging', async () => {
        const h = start({ numPages: 2 });
        await play(h);
        h.rerender(h.props({ numPages: 2, currentPage: 2, textItems: [], textItemsPage: 2, currentSentenceIndex: -1 }));
        await waitFor(() => expect(h.result.current.isPlaying).toBe(false));
        expect(h.setStatus).toHaveBeenLastCalledWith('End of Document');
    });

    it('the same page handed over again mid-sentence still continues to the next one', async () => {
        const h = start();
        await play(h);
        h.rerender(h.props({ textItems: ['One.', 'Two.', 'Three.'], currentSentenceIndex: 0 }));   // a new array, same text
        const audio = [...playing][0];
        playing.delete(audio);
        act(() => { audio.onended(); });
        await waitFor(() => expect(plays).toBe(2));
        expect(h.state.index).toBe(1);
    });

    it('reads with the browser voice when the server was found unreachable', async () => {
        const h = start({ backendAvailable: false });
        act(() => { h.result.current.setIsPlaying(true); });
        await waitFor(() => expect(spoken).toEqual(['One.']));
        expect(apiFetch).not.toHaveBeenCalled();
    });

    it('goes over to the browser voice when the server stops answering, and says so', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true });
        failSynth = true;
        const h = start();
        act(() => { h.result.current.setIsPlaying(true); });
        await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
        await waitFor(() => expect(spoken).toEqual(['One.']));
        expect(h.result.current.isPlaying).toBe(true);
        expect(h.showToast.mock.calls.some(([m]) => /browser/i.test(m))).toBe(true);
    });

    // Whole, a long sentence took longer to voice than the time limit: 45 s of silence, and then the browser's voice
    // for the rest of the document.
    describe('a long sentence', () => {
        const LONG = `${Array.from({ length: 90 }, (_, i) => `part ${i}`).join(', ')}.`;      // over 700 characters
        const PIECES = sentencePieces(LONG);
        const items = ['One.', LONG, 'Three.'];
        let holding;      // texts whose voice doesn't come until `release`
        let release;
        const asked = () => apiFetch.mock.calls.map(([, , , init]) => JSON.parse(init.body).text);
        // The text of each clip that was played, by way of its blob.
        const heard = [];
        const finish = () => {
            const audio = [...playing][0];
            playing.delete(audio);
            act(() => { audio.onended(); });
        };
        const nothingMore = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

        beforeEach(() => {
            heard.length = 0;
            holding = null;
            const texts = new Map();
            let n = 0;
            URL.createObjectURL = vi.fn((blob) => { const url = `blob:long/${++n}`; texts.set(url, blob); return url; });
            HTMLMediaElement.prototype.play.mockImplementation(function play() {
                plays += 1;
                playing.add(this);
                heard.push(texts.get(this.src));
                return Promise.resolve();
            });
            vi.stubGlobal('fetch', async (data) => ({ blob: async () => atob(data.split(',')[1]) }));   // the "clip" is its text
            apiFetch.mockImplementation(async (host, port, path, init) => {
                const { text } = JSON.parse(init.body);
                if (failSynth === true || failSynth === text) throw new Error('down');
                if (holding === text) await new Promise((resolve) => { release = resolve; });
                return { ok: true, json: async () => ({ audio_base64: btoa(text) }) };
            });
        });
        afterEach(() => { vi.unstubAllGlobals(); });

        const at = async (h, count) => {
            await waitFor(() => expect(plays).toBe(count));
            h.rerender(h.props({ textItems: items, currentSentenceIndex: h.state.index }));
        };
        const begin = async (upTo = 1) => {
            const h = start({ textItems: items });
            act(() => { h.result.current.setIsPlaying(true); });
            await at(h, 1);
            for (let n = 2; n <= upTo; n += 1) { finish(); await at(h, n); }
            return h;
        };

        it('is read in pieces, with nothing left out, and stays one sentence on the page', async () => {
            expect(PIECES.length).toBeGreaterThan(2);
            const h = await begin();
            for (let n = 0; n < PIECES.length; n += 1) {
                finish();
                await at(h, n + 2);
                expect(h.state.index).toBe(1);
            }
            finish();
            await at(h, PIECES.length + 2);
            expect(h.state.index).toBe(2);
            expect(heard).toEqual(['One.', ...PIECES, 'Three.']);
            expect(asked()).toEqual(heard);      // each once, and in the order they are read: what is waited for comes first
        });

        it('goes on with its next piece after a pause while that piece was being voiced', async () => {
            holding = PIECES[1];
            const h = await begin(2);
            finish();
            await nothingMore();
            act(() => h.result.current.handlePlayPause());
            await act(async () => { release(); });
            expect(plays).toBe(2);
            act(() => h.result.current.handlePlayPause());
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], PIECES[1]]));
        });

        it('goes on in the same piece after a pause in the middle of it', async () => {
            const h = await begin(3);
            const [audio] = playing;
            const src = audio.src;
            act(() => h.result.current.handlePlayPause());
            expect(playing.size).toBe(0);
            act(() => h.result.current.handlePlayPause());
            await waitFor(() => expect(plays).toBe(4));
            expect(audio.src).toBe(src);
            finish();
            await waitFor(() => expect(heard.at(-1)).toBe(PIECES[2]));
        });

        it('Skip leaves the rest of it out, in a piece and between two', async () => {
            const h = await begin(2);
            act(() => { h.result.current.skipToNextSentence(); });
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], 'Three.']));
            h.unmount();
            playing.clear();
            plays = 0;
            heard.length = 0;
            holding = PIECES[1];
            const between = await begin(2);
            finish();
            await nothingMore();
            act(() => { between.result.current.skipToNextSentence(); });
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], 'Three.']));
            expect(between.state.index).toBe(2);
        });

        it.each([
            ['while it is read', () => {}],
            ['while it is paused', (h) => h.result.current.handlePlayPause()],
            ['after Stop', (h) => h.result.current.stopPlayback()],
        ])('is left at once for the sentence someone chooses, %s', async (_when, before) => {
            const h = await begin(2);
            act(() => before(h));
            h.rerender(h.props({ textItems: items, currentSentenceIndex: h.state.index }));
            act(() => h.result.current.readFrom(2));
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], 'Three.']));
            expect(h.state.index).toBe(2);
            expect(playing.size).toBe(1);
            expect(h.result.current.isPlaying).toBe(true);
        });

        it('can be chosen again after it was left: its sound is not one that was let go', async () => {
            const h = await begin(2);
            const gone = new Set();
            URL.revokeObjectURL.mockImplementation((url) => gone.add(url));
            act(() => { h.result.current.skipToNextSentence(); });
            await waitFor(() => expect(heard.at(-1)).toBe('Three.'));
            act(() => h.result.current.readFrom(1));
            await waitFor(() => expect(heard.at(-1)).toBe(PIECES[0]));
            expect(gone.has([...playing][0].src)).toBe(false);
        });

        it('starts again from its first piece when it is the one chosen', async () => {
            const h = await begin(3);
            act(() => h.result.current.readFrom(1));
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], PIECES[1], PIECES[0]]));
            finish();
            await waitFor(() => expect(heard.at(-1)).toBe(PIECES[1]));
        });

        it('is left behind when another sentence is chosen after the reading was halted for a document', async () => {
            const h = await begin(2);
            act(() => h.result.current.pauseNarration());
            h.rerender(h.props({ textItems: items, currentSentenceIndex: 2 }));
            act(() => h.result.current.handlePlayPause());
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], 'Three.']));
        });

        it('is left behind with its page: the same place on the next page is another sentence', async () => {
            const h = await begin(2);
            act(() => h.result.current.handlePlayPause());
            const next = { currentPage: 2, textItemsPage: 2, textItems: ['New one.', LONG, 'New three.'] };
            h.rerender(h.props({ ...next, currentSentenceIndex: -1 }));
            act(() => { h.setCurrentSentenceIndex(1); });
            h.rerender(h.props({ ...next, currentSentenceIndex: 1 }));
            act(() => { h.result.current.setIsPlaying(true); });
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], 'New three.']));
        });

        it('goes on when the same page is handed over again in the middle of it', async () => {
            const h = await begin(2);
            h.rerender(h.props({ textItems: [...items], currentSentenceIndex: 1 }));
            finish();
            await waitFor(() => expect(heard).toEqual(['One.', PIECES[0], PIECES[1]]));
        });

        it('goes over to the browser voice at the piece the server had no voice for', async () => {
            vi.useFakeTimers({ shouldAdvanceTime: true });
            failSynth = PIECES[1];
            await begin(2);
            finish();
            await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
            await waitFor(() => expect(spoken).toEqual([PIECES[1]]));
            expect(heard).toEqual(['One.', PIECES[0]]);
        });
    });

    it('a pause between two tries loses nothing: Play tries the same sentence again', async () => {
        failSynth = true;
        const h = start();
        act(() => { h.result.current.setIsPlaying(true); });
        await waitFor(() => expect(h.setStatus).toHaveBeenCalledWith(expect.stringContaining('Retry 1/3')));
        act(() => h.result.current.handlePlayPause());
        failSynth = false;
        act(() => h.result.current.handlePlayPause());
        await waitFor(() => expect(plays).toBe(1));
        expect(h.state.index).toBe(0);
    });

    it('what holds no letter and no number is passed over: the voice has no sound for it', async () => {
        const h = start({ textItems: ['____________', 'One.', '. . . . . .', 'Two.'] });
        act(() => { h.result.current.setIsPlaying(true); });
        await waitFor(() => expect(plays).toBe(1));
        expect(h.state.index).toBe(1);
        expect(apiFetch.mock.calls.map(([, , , init]) => JSON.parse(init.body).text)).toEqual(['One.', 'Two.']);
    });
});
