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

it('retries the latest page explicitly, then resumes normal saves', async () => {
    vi.useFakeTimers();
    apiFetch.mockResolvedValueOnce(Response.json(initial))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(Response.json({ revision: 5 }))
        .mockResolvedValueOnce(Response.json({ revision: 6 }));
    const session = await open();
    const status = vi.fn();
    session.onSyncStatus(status);
    session.update(2, 7);
    await session.flush();
    expect(status).toHaveBeenLastCalledWith('retry');
    session.update(3, 1);
    await vi.advanceTimersByTimeAsync(6000);
    expect(apiFetch).toHaveBeenCalledTimes(2);
    await Promise.all([session.retry(), session.retry()]);
    expect(apiFetch).toHaveBeenCalledTimes(3);
    expect(JSON.parse(apiFetch.mock.calls[2][3].body)).toEqual({
        owner: 'reader', page: 3, sentence_index: 1, revision: 4,
    });
    expect(status).toHaveBeenLastCalledWith(null);
    session.update(3, 2);
    await vi.advanceTimersByTimeAsync(5000);
    expect(JSON.parse(apiFetch.mock.calls[3][3].body).revision).toBe(5);
});

it.each([[403, 'blocked'], [409, 'conflict']])('does not retry after HTTP %i', async (code, reason) => {
    apiFetch.mockResolvedValueOnce(Response.json(initial))
        .mockResolvedValueOnce(new Response(null, { status: code }));
    const session = await open();
    const status = vi.fn();
    session.onSyncStatus(status);
    session.update(2, 7);
    await session.flush();
    expect(status).toHaveBeenLastCalledWith(reason);
    session.update(3, 1);
    await session.retry();
    await session.flush();
    expect(apiFetch).toHaveBeenCalledTimes(2);
});

it('never adopts a surprising revision from an unconfirmed write', async () => {
    apiFetch.mockResolvedValueOnce(Response.json(initial))
        .mockResolvedValueOnce(Response.json({ revision: 8 }))
        .mockResolvedValueOnce(new Response(null, { status: 409 }));
    const session = await open();
    const status = vi.fn();
    session.onSyncStatus(status);
    session.update(2, 7);
    await session.flush();
    await session.retry();
    expect(JSON.parse(apiFetch.mock.calls[2][3].body).revision).toBe(4);
    expect(status).toHaveBeenLastCalledWith('conflict');
});
