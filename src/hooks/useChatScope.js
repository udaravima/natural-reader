import { useCallback, useMemo, useState } from 'react';
import { chatProjectsKey } from '../db';

const readSaved = (userId) => {
    if (!userId) return {};
    try {
        const stored = JSON.parse(localStorage.getItem(chatProjectsKey(userId)) || '{}');
        return stored && typeof stored === 'object' ? stored : {};
    } catch {
        return {};
    }
};

/**
 * What a chat is about (C2.1 spec §6): no document, the open document, a
 * project, or several. The engine sends it with every turn (`project_id`, `doc_id`).
 *
 * Three stores feed it. One project is the server's: a chat's stored
 * `scopeProject`, from the session list (`activeSession`). Document vs. none
 * is `useDocUse`'s, which already keeps it per user and per chat. Several
 * projects are this browser's (`saved`), per user and per chat too: the server
 * takes them with each turn and stores none, so without this, opening another
 * chat and coming back showed "No document". The server checks the person's
 * membership of each one on every turn. Until that turn the server still has the
 * chat's one project, so the choice is saved with the project it replaced
 * (`over`). The last piece is `held`: a choice made
 * for the chat on screen, or for a new chat that has no session yet. It is keyed
 * by the chat it was made in, so another chat never inherits it.
 *
 * `project.name` is null when the chat's project exists but the reader can no
 * longer see it (the server hides the name). Nothing here guesses: the next
 * turn still sends its id, and the server's 404 is what clears it.
 */
export function useChatScope({ docUse, activeSessionId, activeSession, hasDoc, userId = null }) {
    // { sessionId: string | null, project: {id, name} | null, projects?, library? }. sessionId null is the new chat.
    const [held, setHeld] = useState(null);
    const [saved, setSaved] = useState(() => ({ userId, all: readSaved(userId) }));
    if (saved.userId !== userId) setSaved({ userId, all: readSaved(userId) });

    const mine = held?.sessionId === activeSessionId ? held : null;
    const stored = activeSessionId ? (activeSession?.scopeProject ?? null) : null;
    const single = mine ? mine.project : stored;
    // Whole-library access is explicit and session-local. Never infer it from an absent project.
    const library = mine?.library === true;
    // A project the server has for this chat is newer than a selection saved here (another device chose it), unless it
    // is the one that selection replaced.
    const kept = saved.userId === userId && activeSessionId ? saved.all[activeSessionId] : null;
    const remembered = useMemo(() => {
        const { over: _, ...choice } = kept ?? {};
        return choice;
    }, [kept]);
    const newer = single && single.id !== kept?.over;
    const projects = mine?.projects ?? (newer || library || !remembered.projectIds?.length ? null : remembered);
    const project = projects ? null : single;   // a message goes to several or to one, never both
    const documentOn = docUse.enabled && hasDoc;

    const scope = useMemo(() => {
        if (projects) return { kind: 'projects', ...projects };
        if (library) return { kind: 'library' };
        if (project) return { kind: 'project', project };
        return { kind: documentOn ? 'document' : 'none' };
    }, [library, project, documentOn, projects]);

    // Keep (or, with null, forget) a chat's selection of several projects.
    const remember = useCallback((sessionId, next) => {
        if (!sessionId) return;
        const all = readSaved(userId);
        if (next) all[sessionId] = next;
        else delete all[sessionId];
        setSaved({ userId, all });
        if (!userId) return;
        try {
            localStorage.setItem(chatProjectsKey(userId), JSON.stringify(all));
        } catch {
            // storage full or blocked: the choice still holds for this session
        }
    }, [userId]);

    // The picker's choice, for the chat on screen. Choosing the document or
    // none also leaves any project (held null: the next turn sends project_id null).
    const setScope = useCallback((next) => {
        const { kind, projectIds, projectNames, projectFiles } = next;
        const several = kind === 'projects'
            ? { projectIds, ...(projectNames && { projectNames }), ...(projectFiles && { projectFiles }) } : null;
        remember(activeSessionId, several && (stored ? { ...several, over: stored.id } : several));
        if (kind === 'project') {
            setHeld({ sessionId: activeSessionId, project: next.project });
            return;
        }
        setHeld({ sessionId: activeSessionId, project: null, library: kind === 'library', projects: several });
        docUse.setEnabled(kind === 'document');
    }, [activeSessionId, docUse, remember, stored]);

    // Pin a chat's project (null: none), whatever chat is on screen: a new chat
    // clearing the last one's, "Ask about this project" holding one for the new
    // chat, an opened chat's stored project. Only the project changes; the
    // operations below change the document's choice with it.
    const hold = useCallback((sessionId, next) => setHeld({ sessionId, project: next }), []);

    // --- A turn's life. The two stores (project here, document in useDocUse) change together, in one place each. ---

    // What this chat has now, read once before a send, while its session id can
    // still change (a new chat, a fork): { project, library, projects, docEnabled }.
    const read = useCallback((sessionId) => ({ project, library, projects, docEnabled: docUse.enabledFor(sessionId) }),
        [project, library, projects, docUse]);

    // A new chat, or a browser-only chat forked to the server, takes the scope
    // of the chat it was sent from (`from`, from read()).
    const adopt = useCallback((sessionId, from) => {
        docUse.adopt(sessionId, from.docEnabled);
        setHeld({ sessionId, project: from.project, library: from.library, projects: from.projects });
        remember(sessionId, from.projects);
    }, [docUse, remember]);

    // A refused first send: the new chat never existed, so its scope goes back
    // to being the person's pending choice (adopt() had reset the document's).
    const restore = useCallback((from) => {
        docUse.setEnabledFor(null, from.docEnabled);
        setHeld({ sessionId: null, project: from.project, library: from.library, projects: from.projects });
    }, [docUse]);

    // The server refused the chat's project (404) and cleared its stored scope:
    // mirror it, so the chat is a general one with no document. `sessionId`
    // null is the new chat.
    const clearProject = useCallback((sessionId) => {
        setHeld({ sessionId, project: null });
        remember(sessionId, null);
        docUse.setEnabledFor(sessionId, false);
    }, [docUse, remember]);

    // The chat was deleted: its project names shouldn't stay behind in this browser.
    const forget = useCallback((sessionId) => remember(sessionId, null), [remember]);

    return useMemo(
        () => ({ scope, setScope, hold, read, adopt, restore, clearProject, forget }),
        [scope, setScope, hold, read, adopt, restore, clearProject, forget],
    );
}
