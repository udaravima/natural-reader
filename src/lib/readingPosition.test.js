import { afterEach, expect, it, vi } from 'vitest';
import { openPosition } from './readingPosition';
import { apiFetch } from '../utils/apiFetch';

vi.mock('../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
const initial = { owner: 'reader', page: 2, sentence_index: 3, revision: 4 };
const notify = vi.fn();
const open = () => openPosition('', '', 'a'.repeat(64), 'reader', notify);

afterEach(() => {
    vi.useRealTimers();
    vi.resetAllMocks();
});

it('does not save on open and coalesces changes while a previous save is pending', async () => {
    vi.useFakeTimers();
    let finish;
    apiFetch.mockResolvedValueOnce(Response.json(initial))
        .mockReturnValueOnce(new Promise(resolve => { finish = resolve; }))
        .mockResolvedValueOnce(Response.json({ revision: 6 }));
    const session = await open();
    expect(session.initial).toEqual({ page: 2, sentenceIndex: 3 });
    session.update(2, 3);
    await vi.advanceTimersByTimeAsync(6000);
    expect(apiFetch).toHaveBeenCalledTimes(1);
    session.update(2, 4);
    session.update(2, 5);
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(apiFetch.mock.calls[1][3].body)).toEqual({ ...initial, sentence_index: 5 });
    session.update(3, -1);
    await session.flush();
    expect(apiFetch).toHaveBeenCalledTimes(2);
    finish(Response.json({ revision: 5 }));
    await vi.advanceTimersByTimeAsync(1);
    expect(JSON.parse(apiFetch.mock.calls[2][3].body)).toEqual({
        owner: 'reader', page: 3, sentence_index: -1, revision: 5,
    });
});

it('stops after a failed write instead of retrying an uncertain revision', async () => {
    apiFetch.mockResolvedValueOnce(Response.json(initial)).mockRejectedValueOnce(new Error());
    const session = await open();
    session.update(2, 5);
    await session.flush();
    session.update(2, 6);
    await session.flush();
    expect(apiFetch).toHaveBeenCalledTimes(2);
    expect(notify).toHaveBeenCalledOnce();
});

it('falls back locally when the server is unavailable', async () => {
    apiFetch.mockRejectedValueOnce(new Error());
    expect(await open()).toBeNull();
    expect(notify).toHaveBeenCalledOnce();
});

it('refuses a response for a different signed-in user', async () => {
    apiFetch.mockResolvedValueOnce(Response.json({ ...initial, owner: 'other' }));
    await expect(open()).rejects.toThrow('Account changed');
});
