import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';

vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../utils/apiFetch';
import { useTtsEngine } from './useTtsEngine';

// The chat and Talk speak through /v1/chat/voice, which the server answers with Kokoro or Google (spec
// 2026-11-03-google-speech); documents keep /v1/synthesize.
describe('the chat voice', () => {
    beforeEach(() => {
        URL.createObjectURL = vi.fn(() => 'blob:x');
        URL.revokeObjectURL = vi.fn();
        apiFetch.mockImplementation(async () => ({ ok: true, json: async () => ({ audio_base64: 'UklGRg==' }) }));
    });
    afterEach(() => vi.restoreAllMocks());

    const props = {
        textItems: [], currentSentenceIndex: -1, setCurrentSentenceIndex: vi.fn(), playbackIndexRef: { current: -1 },
        currentPage: 1, setCurrentPage: vi.fn(), numPages: 1, selectedVoice: 'bf_emma', playbackSpeed: 1.2,
        isLocalhost: true, volume: 1, apiHost: '', apiPort: '', requestTimeout: 30, unlimitedBatchTimeout: false,
        backendAvailable: true, pdfFileName: 'a.pdf', setStatus: vi.fn(), showToast: vi.fn(),
    };

    it('asks the chat voice route, with the person\'s own voice and speed for Kokoro to use', async () => {
        const { result } = renderHook(() => useTtsEngine(props));
        expect(await result.current.synthesizeChat('Hello.')).toBe('blob:x');
        const [, , path, request] = apiFetch.mock.calls[0];
        expect(path).toBe('/v1/chat/voice');
        expect(JSON.parse(request.body)).toEqual({ text: 'Hello.', voice: 'bf_emma', speed: 1.2 });
    });

    // Voice timings: the server says who spoke a sentence and how long it took; Talk asks to be told.
    it('hands the server\'s own timing to whoever asked for it, and nothing from an older server', async () => {
        const { result } = renderHook(() => useTtsEngine(props));
        const onMeta = vi.fn();
        await result.current.synthesizeChat('Hello.', { onMeta });
        expect(onMeta).not.toHaveBeenCalled();
        apiFetch.mockImplementation(async () => ({ ok: true, json: async () => ({
            audio_base64: 'UklGRg==', engine: 'google', where: 'Google Cloud', engine_seconds: 0.8,
        }) }));
        await result.current.synthesizeChat('Hello.', { onMeta });
        expect(onMeta).toHaveBeenCalledWith({ engine: 'google', where: 'Google Cloud', engineSeconds: 0.8 });
    });

    // Spec 2026-11-04-speech-choices: the person's own Google voice, for when Google reads the replies.
    it('a chosen Google voice goes with the reply speech, and not with a document\'s', async () => {
        const { result } = renderHook(() => useTtsEngine({ ...props, googleVoice: 'Puck' }));
        await result.current.synthesizeChat('Hello.');
        expect(JSON.parse(apiFetch.mock.calls[0][3].body)).toEqual({ text: 'Hello.', voice: 'bf_emma', speed: 1.2, google_voice: 'Puck' });
        await result.current.synthesizeText('Page one.');
        expect(JSON.parse(apiFetch.mock.calls[1][3].body)).not.toHaveProperty('google_voice');
    });

    // Spec 2026-11-18-chirp-voice: the person's own English accent for Google's voices.
    it('a chosen English accent goes with the reply speech, and not with a document\'s', async () => {
        const { result } = renderHook(() => useTtsEngine({ ...props, googleAccent: 'en-GB' }));
        await result.current.synthesizeChat('Hello.');
        expect(JSON.parse(apiFetch.mock.calls[0][3].body)).toEqual({ text: 'Hello.', voice: 'bf_emma', speed: 1.2, google_accent: 'en-GB' });
        await result.current.synthesizeText('Page one.');
        expect(JSON.parse(apiFetch.mock.calls[1][3].body)).not.toHaveProperty('google_accent');
    });

    it('a document sentence still goes to Kokoro', async () => {
        const { result } = renderHook(() => useTtsEngine(props));
        await result.current.synthesizeText('Page one.');
        expect(apiFetch.mock.calls[0][2]).toBe('/v1/synthesize');
    });

    it('a refusal is no audio, as before', async () => {
        apiFetch.mockImplementation(async () => ({ ok: false, status: 503, json: async () => ({}) }));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const { result } = renderHook(() => useTtsEngine(props));
        expect(await result.current.synthesizeChat('Hello.')).toBeNull();
    });

    it('a refused sentence says why, once for a run of them', async () => {
        apiFetch.mockImplementation(async () => ({
            ok: false, status: 503,
            json: async () => ({ detail: { error: 'voice_failed', message: "Google's quota for voices is used up for now" } }),
        }));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const showToast = vi.fn();
        const { result } = renderHook(() => useTtsEngine({ ...props, showToast }));
        await result.current.synthesizeChat('One.');
        await result.current.synthesizeChat('Two.');
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(showToast).toHaveBeenCalledWith("Google's quota for voices is used up for now", 5000);
    });

    it('a reply read aloud hears the refusal itself, and says it with what happens next', async () => {
        apiFetch.mockImplementation(async () => ({
            ok: false, status: 503, json: async () => ({ detail: { error: 'voice_failed', message: 'Used up' } }),
        }));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const showToast = vi.fn();
        const onRefused = vi.fn();
        const { result } = renderHook(() => useTtsEngine({ ...props, showToast }));
        expect(await result.current.synthesizeChat('One.', { onRefused })).toBeNull();
        expect(onRefused).toHaveBeenCalledExactlyOnceWith({ status: 503, reason: 'Used up' });
        expect(showToast).not.toHaveBeenCalled();
    });
});
