/**
 * Session-storage abstraction wrapping legacy IndexedDB + new Postgres backend.
 *
 * Reads merge both stores. The server writes messages itself as each turn
 * streams (C1). A legacy IDB session is read-only until continued; then
 * `importLegacy` copies it to Postgres under a new id. The IDB entry stays as
 * it was, so continuing it again from the sidebar makes another copy.
 *
 * When the backend is unreachable, read calls degrade to IDB-only and write
 * calls resolve falsy without throwing. Callers (useChatEngine) treat that as
 * "session not persisted" and surface a toast — the live chat itself is
 * independent (the server runs and saves each turn).
 */
import * as idb from '../db';
import { apiFetch } from '../utils/apiFetch';
import { refusalMessage } from './apiErrors';
import { stripAttachmentData } from '../utils/attachment';

const LOCAL_IDS = new Set();
let lastBackendReachable = null; // null=unknown, true/false

export function makeSessionStore({ apiHost, apiPort, onBackendOffline }) {
    const fetchJson = async (path, init) => {
        const res = await apiFetch(apiHost, apiPort, path, init);
        if (!res.ok) {
            const err = new Error(`HTTP ${res.status}`);
            err.status = res.status;
            throw err;
        }
        // 204 / empty body
        if (res.status === 204) return null;
        const text = await res.text();
        return text ? JSON.parse(text) : null;
    };

    const notifyOffline = (e) => {
        if (lastBackendReachable !== false) {
            lastBackendReachable = false;
            onBackendOffline?.(e);
        }
    };
    const notifyOnline = () => { lastBackendReachable = true; };

    return {
        /**
         * List sessions from both stores, tagged with `source`. Newest first.
         * Backend failure is silent — the caller still sees legacy IDB sessions.
         */
        getRecentSessions: async ({ background = false, phoneActivity } = {}) => {
            if (background && phoneActivity) {
                try {
                    const activity = await fetchJson('/v1/chat/sessions/phone/activity');
                    if (activity.count === phoneActivity.count && activity.latest === phoneActivity.latest) return null;
                } catch { return null; }
            }
            const [pgRes, idbRes] = await Promise.allSettled([
                fetchJson('/v1/chat/sessions'),
                idb.getRecentSessions(),
            ]);

            const pg = (pgRes.status === 'fulfilled' && Array.isArray(pgRes.value))
                ? pgRes.value.map((s) => ({ ...s, source: 'pg' }))
                : [];
            if (pgRes.status === 'fulfilled') notifyOnline();
            else if (background) return null; // Keep the visible list during a transient outage.
            else notifyOffline(pgRes.reason);

            const local = (idbRes.status === 'fulfilled')
                ? idbRes.value.map((s) => ({ ...s, source: 'local' }))
                : [];

            LOCAL_IDS.clear();
            for (const s of local) LOCAL_IDS.add(s.id);

            return [...pg, ...local].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
        },

        /**
         * Load a full session. Looks in IDB if the id is known-local, otherwise
         * tries Postgres first and falls back to IDB on 404 / network error.
         */
        getSession: async (id) => {
            if (!id) return null;
            if (LOCAL_IDS.has(id)) return idb.getSession(id);
            try {
                const data = await fetchJson(`/v1/chat/sessions/${encodeURIComponent(id)}`);
                notifyOnline();
                return data;
            } catch (e) {
                if (e.status !== 404) notifyOffline(e);
                return idb.getSession(id);
            }
        },

        /**
         * Copy a legacy browser-only chat to the server so it can be continued
         * (C1 ruling R6). Attachment bytes stay behind: only metadata goes up.
         * Resolves the new server session id, or null on failure.
         */
        importLegacy: async (id) => {
            const record = await idb.getSession(id);
            if (!record) return null;
            const payload = {
                title: record.title || 'New chat',
                model: record.model || null,
                createdAt: record.createdAt || null,
                messages: (record.messages || []).map((m) => ({
                    ...m,
                    attachments: (m.attachments || []).map(stripAttachmentData),
                })),
                events: record.events || [],
                pins: record.pins || [],
            };
            try {
                const out = await fetchJson('/v1/chat/sessions/import', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload),
                });
                notifyOnline();
                return out?.id || null;
            } catch (e) {
                notifyOffline(e);
                return null;
            }
        },

        /**
         * Delete a session. IDB sessions delete locally; Postgres sessions hit
         * the API.
         */
        deleteSession: async (id) => {
            if (!id) return false;
            if (LOCAL_IDS.has(id)) {
                LOCAL_IDS.delete(id);
                return idb.deleteSession(id);
            }
            try {
                await fetchJson(`/v1/chat/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
                notifyOnline();
                return true;
            } catch (e) {
                if (e.status === 404) return true; // already gone
                notifyOffline(e);
                return false;
            }
        },

        /**
         * Rename via the PATCH endpoint for pg sessions; legacy IDB sessions are
         * renamed in place.
         */
        renameSession: async (id, newTitle) => {
            const trimmed = (newTitle || '').trim();
            if (!id || !trimmed) return false;
            if (LOCAL_IDS.has(id)) {
                const record = await idb.getSession(id);
                if (!record) return false;
                record.title = trimmed.slice(0, 60);
                record.updatedAt = Date.now();
                return idb.saveSession(record);
            }
            try {
                await fetchJson(`/v1/chat/sessions/${encodeURIComponent(id)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ title: trimmed.slice(0, 60) }),
                });
                notifyOnline();
                return true;
            } catch (e) {
                notifyOffline(e);
                return false;
            }
        },

        /**
         * Persist just the pins for a session (instant save on pin add/remove).
         * Mirrors renameSession: local IDB sessions update in place; pg sessions
         * hit the PATCH endpoint. Degrades to falsy/offline without throwing.
         */
        updateSessionPins: async (id, pins) => {
            if (!id) return false;
            if (LOCAL_IDS.has(id)) {
                const record = await idb.getSession(id);
                if (!record) return false;
                record.pins = pins;
                record.updatedAt = Date.now();
                return idb.saveSession(record);
            }
            try {
                await fetchJson(`/v1/chat/sessions/${encodeURIComponent(id)}`, {
                    method: 'PATCH',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ pins }),
                });
                notifyOnline();
                return true;
            } catch (e) {
                if (e.status !== 404) notifyOffline(e);
                return false;
            }
        },

        /**
         * Generate title (helper spec §6): the server's helper model writes this chat's title in the background; the
         * chat then says `titlePending` until it lands. Resolves {ok: true}, or {ok: false, message} with the
         * server's refusal sentence. Browser-only chats have no server to ask.
         */
        generateTitle: async (id) => {
            if (!id || LOCAL_IDS.has(id)) return { ok: false };
            try {
                const res = await apiFetch(apiHost, apiPort, `/v1/chat/sessions/${encodeURIComponent(id)}/title`,
                    { method: 'POST' });
                notifyOnline();
                if (res.ok) return { ok: true };
                return { ok: false, message: (await refusalMessage(res)) || `Could not write a title (HTTP ${res.status}).` };
            } catch (e) {
                notifyOffline(e);
                return { ok: false, message: 'The server could not be reached.' };
            }
        },

        /** True if `id` is in the legacy IDB store. Used by callers that want to
         * disable destructive UI for read-only sessions. */
        isLocalId: (id) => LOCAL_IDS.has(id),
    };
}
