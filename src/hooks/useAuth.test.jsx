import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useAuth } from './useAuth';
import { apiFetch } from '../utils/apiFetch';

const jsonResponse = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('useAuth', () => {
  beforeEach(() => { globalThis.fetch = vi.fn(); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('resolves to active with the user on a 200 /me', async () => {
    globalThis.fetch.mockResolvedValue(jsonResponse(200, { id: '1', email: 'a@x.io', role: 'admin' }));
    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('active'));
    expect(result.current.user).toEqual({ id: '1', email: 'a@x.io', role: 'admin', capabilities: [] });
  });

  it('resolves to anonymous on 401', async () => {
    globalThis.fetch.mockResolvedValue(new Response('', { status: 401 }));
    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('anonymous'));
  });

  it('resolves to pending on a 403 with detail.status=pending', async () => {
    globalThis.fetch.mockResolvedValue(jsonResponse(403, { detail: { status: 'pending' } }));
    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('pending'));
  });

  it('resolves to disabled on a 403 with detail.status=disabled', async () => {
    globalThis.fetch.mockResolvedValue(jsonResponse(403, { detail: { status: 'disabled' } }));
    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('disabled'));
  });

  it('resolves to error when the request throws', async () => {
    globalThis.fetch.mockRejectedValue(new Error('network'));
    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('error'));
  });

  it('exposes capabilities from /v1/auth/me', async () => {
    globalThis.fetch.mockResolvedValue(
      jsonResponse(200, { id: 'u', email: 'e@x.io', role: 'member', capabilities: ['reader'] })
    );
    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('active'));
    expect(result.current.user.capabilities).toEqual(['reader']);
  });

  it('re-probes /v1/auth/me when a 403 missing_capability surfaces from any apiFetch call', async () => {
    const meBody = { id: 'u', email: 'e@x.io', role: 'member', capabilities: ['reader'] };
    globalThis.fetch.mockImplementation((url) => {
      if (url === '/v1/auth/me') return Promise.resolve(jsonResponse(200, meBody));
      return Promise.resolve(jsonResponse(403, { detail: { error: 'missing_capability', capability: 'chat' } }));
    });

    const { result } = renderHook(() => useAuth('', ''));
    await waitFor(() => expect(result.current.state).toBe('active'));
    const meCallsBefore = globalThis.fetch.mock.calls.filter(([url]) => url === '/v1/auth/me').length;
    expect(meCallsBefore).toBe(1);

    // A 403 missing_capability from some unrelated apiFetch call elsewhere in
    // the app should trigger useAuth's registered forbidden handler, which
    // re-runs the /me probe — this is the seam apiFetch.js exercises directly;
    // here we verify useAuth actually wires itself up to it end-to-end.
    await apiFetch('', '', '/v1/chat');

    await waitFor(() => {
      const meCallsAfter = globalThis.fetch.mock.calls.filter(([url]) => url === '/v1/auth/me').length;
      expect(meCallsAfter).toBeGreaterThan(meCallsBefore);
    });
  });

  it('stays active while that re-probe runs: the app is not sent back to the loading screen', async () => {
    let releaseMe;
    const states = [];
    const meBody = { id: 'u', email: 'e@x.io', role: 'member', capabilities: ['chat'] };
    globalThis.fetch.mockImplementation((url) => {
      if (url !== '/v1/auth/me') {
        return Promise.resolve(jsonResponse(403, { detail: { error: 'missing_capability', capability: 'reader' } }));
      }
      if (!releaseMe) { releaseMe = () => {}; return Promise.resolve(jsonResponse(200, meBody)); }
      return new Promise((resolve) => { releaseMe = () => resolve(jsonResponse(200, { ...meBody, capabilities: [] })); });
    });
    const { result } = renderHook(() => { const a = useAuth('', ''); states.push(a.state); return a; });
    await waitFor(() => expect(result.current.state).toBe('active'));
    states.length = 0;

    // Three refused calls in a row (a chat-only person's reply being read aloud): one probe, no flash.
    await apiFetch('', '', '/v1/tts');
    await apiFetch('', '', '/v1/tts');
    await apiFetch('', '', '/v1/tts');
    expect(globalThis.fetch.mock.calls.filter(([url]) => url === '/v1/auth/me')).toHaveLength(2);
    expect(result.current.state).toBe('active');

    releaseMe();
    await waitFor(() => expect(result.current.user.capabilities).toEqual([]));   // the new set arrives in place
    expect(states).not.toContain('loading');
  });

  describe('a picture on its way from the sign-in account', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());
    const me = (over = {}) => jsonResponse(200, { id: '1', email: 'a@x.io', role: 'member', capabilities: ['reader'],
      avatar_url: null, avatar_source: 'provider', provider_picture: true, avatar_pending: true, ...over });
    const start = async (...answers) => {
      answers.forEach((a) => globalThis.fetch.mockImplementationOnce(async () => a()));
      const hook = renderHook(() => useAuth('', ''));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(hook.result.current.state).toBe('active');
      return hook;
    };

    it('appears by itself, and the questions stop', async () => {
      const { result } = await start(() => me(), () => me(),
        () => me({ avatar_url: '/v1/users/1/avatar?v=1', avatar_pending: false }));
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(result.current.user.avatar_url).toBe('/v1/users/1/avatar?v=1');
      expect(result.current.user.avatar_pending).toBe(false);
      expect(globalThis.fetch).toHaveBeenCalledTimes(3);
    });

    it('asks nothing more when no picture is on its way', async () => {
      await start(() => me({ avatar_pending: false }));
      await act(() => vi.advanceTimersByTimeAsync(60_000));
      expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('changes only the picture, and nothing at all while it waits', async () => {
      const { result } = await start(() => me(), () => me({ capabilities: [], email: 'other@x.io' }),
        () => me({ avatar_url: '/a', avatar_pending: false, capabilities: [], email: 'other@x.io' }));
      const before = result.current.user;
      await act(() => vi.advanceTimersByTimeAsync(1_500));
      expect(globalThis.fetch).toHaveBeenCalledTimes(2);
      expect(result.current.user).toBe(before);
      await act(() => vi.advanceTimersByTimeAsync(2_500));
      expect(result.current.user).toMatchObject({ avatar_url: '/a', email: 'a@x.io', capabilities: ['reader'] });
    });

    it('a picture uploaded meanwhile is not taken back by a late answer', async () => {
      let answer;
      globalThis.fetch.mockImplementationOnce(async () => me())
        .mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
      const { result } = renderHook(() => useAuth('', ''));
      await act(() => vi.advanceTimersByTimeAsync(0));
      await act(() => vi.advanceTimersByTimeAsync(2_500));
      act(() => result.current.patchUser({ avatar_url: '/mine', avatar_source: 'own', avatar_pending: false }));
      await act(async () => { answer(me({ avatar_url: '/theirs', avatar_pending: false })); });
      expect(result.current.user.avatar_url).toBe('/mine');
    });

    it('gives up after half a minute, also when the server never answers well', async () => {
      globalThis.fetch.mockImplementationOnce(async () => me()).mockImplementation(async () => new Response('', { status: 500 }));
      const { result } = renderHook(() => useAuth('', ''));
      await act(() => vi.advanceTimersByTimeAsync(0));
      expect(result.current.user.avatar_pending).toBe(true);
      await act(() => vi.advanceTimersByTimeAsync(120_000));
      expect(result.current.user.avatar_pending).toBe(false);
      expect(result.current.state).toBe('active');
      expect(globalThis.fetch.mock.calls.length).toBeLessThanOrEqual(20);
    });
  });
});
