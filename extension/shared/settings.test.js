import { describe, it, expect } from 'vitest';
import { DEFAULTS, getSettings, setSettings, getToken, setToken, bindLegacyToken, originPattern } from './settings.js';
import { VOICES, DEFAULT_VOICE } from './voices.js';

function fakeStorage(initial = {}) {
    const store = { ...initial };
    return {
        get: async (keys) => {
            const out = {};
            for (const k of keys) if (k in store) out[k] = store[k];
            return out;
        },
        set: async (patch) => { Object.assign(store, patch); },
        _store: store,
    };
}

describe('settings', () => {
    it('returns defaults when storage is empty', async () => {
        expect(await getSettings(fakeStorage())).toEqual(DEFAULTS);
    });
    it('merges stored values over defaults', async () => {
        const s = fakeStorage({ voice: 'am_michael' });
        expect(await getSettings(s)).toEqual({ ...DEFAULTS, voice: 'am_michael' });
    });
    it('persists a patch and returns the merged result', async () => {
        const s = fakeStorage();
        const result = await setSettings({ speed: 1.5 }, s);
        expect(result.speed).toBe(1.5);
        expect(s._store.speed).toBe(1.5);
    });
});

describe('access token', () => {
    it('is empty until set', async () => {
        expect(await getToken('https://reader', fakeStorage())).toBe('');
    });
    it('is stored trimmed, and an empty value removes it', async () => {
        const s = fakeStorage();
        await setToken('  nrp_abc \n', 'https://reader', s);
        expect(await getToken('https://reader', s)).toBe('nrp_abc');
        await setToken('   ', 'https://reader', s);
        expect(await getToken('https://reader', s)).toBe('');
    });
    it('binds an existing token once and never follows a synced server change', async () => {
        const s = fakeStorage({ token: 'old' });
        await bindLegacyToken('https://reader', s);
        await bindLegacyToken('https://other', s);
        expect(await getToken('https://reader', s)).toBe('old');
        expect(await getToken('https://other', s)).toBe('');
        expect(await getToken('https://reader:8080', s)).toBe('');
    });
    it('is not part of the synced settings', async () => {
        const s = fakeStorage({ token: 'nrp_abc' });
        expect('token' in (await getSettings(s))).toBe(false);
    });
});

describe('originPattern', () => {
    it('turns a backend URL into a host-permission pattern', () => {
        expect(originPattern('https://reader.example.com/api')).toBe('https://reader.example.com/*');
        expect(originPattern('http://localhost:8000')).toBe('http://localhost/*');
    });
    it('is null for something that is not an http(s) URL', () => {
        expect(originPattern('not a url')).toBe(null);
        expect(originPattern('file:///etc/passwd')).toBe(null);
    });
});

describe('voices', () => {
    it('matches the Reader voice catalog', async () => {
        const { KOKORO_VOICES } = await import('../../src/constants.js');
        expect(KOKORO_VOICES).toMatchObject(VOICES);
    });
    it('has 50 well-formed entries', () => {
        expect(VOICES).toHaveLength(50);
        for (const v of VOICES) {
            expect(typeof v.id).toBe('string');
            expect(typeof v.name).toBe('string');
        }
    });
    it('default voice exists in the list and matches settings default', () => {
        expect(VOICES.some((v) => v.id === DEFAULT_VOICE)).toBe(true);
        expect(DEFAULTS.voice).toBe(DEFAULT_VOICE);
    });
});
