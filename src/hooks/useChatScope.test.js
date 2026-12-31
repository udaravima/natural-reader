import { describe, it, expect, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useChatScope } from './useChatScope';
import { chatProjectsKey } from '../db';

const HILL = { id: 'hill', name: 'Hill' }, HARBOR = { id: 'harbor', name: 'Harbor' };
const BOTH = { kind: 'projects', projectIds: ['hill', 'harbor'], projectNames: ['Hill', 'Harbor'] };
const docUse = { enabled: false, setEnabled: () => {}, enabledFor: () => false, setEnabledFor: () => {}, adopt: () => {} };

/** The chat list as the server has it: { [chat]: its project }. `open` is what opening a chat does. */
function chats(stored) {
    const props = (id) => ({ docUse, activeSessionId: id, activeSession: id && { id, scopeProject: stored[id] ?? null }, hasDoc: false, userId: 'u1' });
    const hook = renderHook((id) => useChatScope(props(id)), { initialProps: null });
    return {
        scope: () => hook.result.current.scope,
        pick: (next) => act(() => { hook.result.current.setScope(next); }),
        open: (id) => {
            act(() => { hook.result.current.hold(id, stored[id] ?? null); });
            hook.rerender(id);
        },
        engine: () => hook.result.current,
    };
}
const saved = () => JSON.parse(localStorage.getItem(chatProjectsKey('u1')));

beforeEach(() => { localStorage.clear(); });

describe('a choice of several projects, not sent yet', () => {
    it('survives a visit to another chat, though the server still has the one project it replaced', () => {
        const chat = chats({ a: HILL });
        chat.open('a');
        expect(chat.scope()).toEqual({ kind: 'project', project: HILL });
        chat.pick(BOTH);
        chat.open('b');
        expect(chat.scope().kind).toBe('none');
        chat.open('a');
        expect(chat.scope()).toEqual(BOTH);                          // and nothing of how it is kept
        expect(chat.engine().read('a')).toMatchObject({ project: null, projects: { projectIds: ['hill', 'harbor'] } });
    });

    it('survives a reload', () => {
        const before = chats({ a: HILL });
        before.open('a');
        before.pick(BOTH);
        const after = chats({ a: HILL });
        after.open('a');
        expect(after.scope()).toEqual(BOTH);
    });

    it('survives being changed before it was ever sent', () => {
        const chat = chats({ a: HILL });
        chat.open('a');
        chat.pick({ kind: 'projects', projectIds: ['harbor', 'north'] });
        chat.pick(BOTH);
        chat.open('b');
        chat.open('a');
        expect(chat.scope()).toEqual(BOTH);
    });

    it('gives way to one project chosen since: here, or on another device', () => {
        const stored = { a: HILL };
        const chat = chats(stored);
        chat.open('a');
        chat.pick(BOTH);
        chat.open('b');
        stored.a = HARBOR;
        chat.open('a');
        expect(chat.scope()).toEqual({ kind: 'project', project: HARBOR });
        chat.pick({ kind: 'project', project: HILL });
        expect(saved()).toEqual({});
    });
});

it('a sent choice of several holds: the server has no project for that chat then', () => {
    const stored = { a: HILL };
    const chat = chats(stored);
    chat.open('a');
    chat.pick(BOTH);
    stored.a = null;
    chat.open('b');
    chat.open('a');
    expect(chat.scope()).toEqual(BOTH);
});

it('a choice saved by an older version still gives way to the server\'s project', () => {
    localStorage.setItem(chatProjectsKey('u1'), JSON.stringify({ a: { projectIds: ['hill', 'harbor'] } }));
    const chat = chats({ a: HILL });
    chat.open('a');
    expect(chat.scope()).toEqual({ kind: 'project', project: HILL });
});

it('a new chat made from a chat takes its projects, and not what they replaced there', () => {
    const chat = chats({ a: HILL });
    chat.open('a');
    chat.pick(BOTH);
    chat.open('b');
    chat.open('a');
    act(() => { chat.engine().adopt('c', chat.engine().read('a')); });
    expect(saved().c).toEqual({ projectIds: ['hill', 'harbor'], projectNames: ['Hill', 'Harbor'] });
});
