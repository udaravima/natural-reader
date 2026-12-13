import { renderHook, act, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useChatFollowUp } from './useChatFollowUp';

function setup() {
    const send = vi.fn(async () => ({ sent: true }));
    const interrupt = vi.fn();
    const hook = renderHook(({ status = 'streaming', id = 'turn', sessionId = 'chat', destination = 'local' }) =>
        useChatFollowUp({ userId: 'alice', sessionId, last: { id, role: 'assistant', status },
            busy: status === 'streaming', destination, send, interrupt }), { initialProps: {} });
    return { ...hook, send, interrupt };
}

it('sends one queued message after completion without stopping', async () => {
    const { result, rerender, send, interrupt } = setup();
    act(() => result.current.queue('Next'));
    expect(interrupt).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    rerender({ status: 'complete' });
    await waitFor(() => expect(send).toHaveBeenCalledWith('Next', [], { followUp: true }));
    expect(send).toHaveBeenCalledTimes(1);
    expect(result.current.item).toBeUndefined();
});

it('steers only the selected reply and waits for its partial answer to be saved', async () => {
    const { result, rerender, send, interrupt } = setup();
    act(() => result.current.queue('Use Tamil', true));
    expect(interrupt).toHaveBeenCalledWith('chat', 'turn');
    expect(send).not.toHaveBeenCalled();
    rerender({ status: 'aborted' });
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
});

it('holds a follow-up on session switches and changed models, and permits removal', () => {
    const { result, rerender, send } = setup();
    act(() => result.current.queue('Private'));
    rerender({ sessionId: 'other', status: 'complete' });
    expect(result.current.item).toBeUndefined();
    rerender({ destination: 'remote', status: 'complete' });
    expect(result.current.blocked).toBe(true);
    act(() => result.current.remove());
    rerender({ status: 'complete' });
    expect(result.current.item).toBeUndefined();
    expect(send).not.toHaveBeenCalled();
});

it('leaves refused text available to edit', async () => {
    const { result, rerender, send } = setup();
    send.mockResolvedValueOnce({ sent: false, refused: true });
    act(() => result.current.queue('Retry this'));
    rerender({ status: 'complete' });
    await waitFor(() => expect(result.current.blocked).toBe(true));
    expect(result.current.item.text).toBe('Retry this');
});
