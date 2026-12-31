import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';
import { describeRefusal } from '../../lib/apiErrors';
import { Refusal } from '../Refusal';

function hasNote(list, note) {
    const key = (note || '').trim().toLowerCase();
    return (list || []).some((n) => (n || '').trim().toLowerCase() === key);
}

const LOCAL_TIP = "Learned in a chat on your own server's model. Not shown to cloud models.";

function scopeTitle(s) {
    if (s.scopeKind === 'project') {
        if (s.scopeName) return `Project: ${s.scopeName}`;
        return "A project you're no longer in";
    }
    if (!s.scopeName) return 'A deleted profile';
    return s.scopeAvailable === false ? `Profile: ${s.scopeName} (turned off)` : `Profile: ${s.scopeName}`;
}

function LocalBadge() {
    return (
        <span
            title={LOCAL_TIP}
            className="ml-1.5 px-1 py-0.2 rounded text-[9px] font-bold uppercase tracking-wide bg-emerald-500/15 text-emerald-600"
        >
            Local
        </span>
    );
}

function ReleaseButton({ note, busy, onClick }) {
    return (
        <button
            type="button"
            disabled={busy}
            aria-label={`Allow in cloud chats: ${note}`}
            onClick={onClick}
            className="text-[10px] text-emerald-500 underline"
        >
            Allow in cloud chats
        </button>
    );
}

function ScopeMemoryCard({
    title,
    listLabel,
    scopeKind,
    scopeId,
    notes,
    pinned,
    archived,
    local,
    helperAvailable,
    helperLocal,
    canCompact,
    maxNotes,
    noteMaxChars,
    busy,
    theme,
    message,
    onSave,
    onCompact,
}) {
    const [editingIdx, setEditingIdx] = useState(null);
    const [editDraft, setEditDraft] = useState('');
    const [showArchived, setShowArchived] = useState(false);
    const [replacingArchIdx, setReplacingArchIdx] = useState(null);

    const activeNotes = notes || [];
    const pinnedNotes = pinned || [];
    const archivedNotes = archived || [];
    const localKnown = Array.isArray(local);
    const localNotes = localKnown ? local : [];
    // Marks follow the note text; only texts still on the card keep one.
    const save = (nextNotes, nextPinned, nextArchived, nextLocal) => {
        const present = [...nextNotes, ...nextArchived].map((n) => n.trim().toLowerCase());
        // A response without marks must never release any: omit `local` and the server keeps them.
        const kept = !localKnown ? undefined : nextLocal.filter((n) => present.includes(n.trim().toLowerCase()));
        return onSave(scopeKind, scopeId, nextNotes, nextPinned, nextArchived, kept);
    };
    const release = (note) => save(
        activeNotes, pinnedNotes, archivedNotes,
        localNotes.filter((n) => n.trim().toLowerCase() !== note.trim().toLowerCase()),
    );
    const unpinned = activeNotes.filter((n) => !hasNote(pinnedNotes, n));
    const unpinnedCount = unpinned.length;
    const localUnpinned = unpinned.filter((n) => hasNote(localNotes, n)).length;
    const localActive = activeNotes.filter((n) => hasNote(localNotes, n)).length;
    const isFull = activeNotes.length >= maxNotes;

    const startEdit = (idx) => {
        setEditingIdx(idx);
        setEditDraft(activeNotes[idx] || '');
    };

    const commitEdit = async (idx) => {
        const trimmed = editDraft.trim();
        if (!trimmed) return;
        const oldNote = activeNotes[idx];
        const nextNotes = activeNotes.map((n, i) => (i === idx ? trimmed : n));
        const nextPinned = hasNote(pinnedNotes, oldNote)
            ? pinnedNotes.map((p) => (p.trim().toLowerCase() === oldNote.trim().toLowerCase() ? trimmed : p))
            : [...pinnedNotes, trimmed]; // user-edited notes become pinned to protect manual edits
        const nextLocal = hasNote(localNotes, oldNote)
            ? localNotes.map((n) => (n.trim().toLowerCase() === oldNote.trim().toLowerCase() ? trimmed : n))
            : localNotes; // editing a local note keeps its mark
        if (await save(nextNotes, nextPinned, archivedNotes, nextLocal)) setEditingIdx(null);
    };

    const togglePin = async (note) => {
        const nextPinned = hasNote(pinnedNotes, note)
            ? pinnedNotes.filter((p) => p.trim().toLowerCase() !== note.trim().toLowerCase())
            : [...pinnedNotes, note];
        await save(activeNotes, nextPinned, archivedNotes, localNotes);
    };

    const removeActive = async (idx) => {
        const removed = activeNotes[idx];
        const nextNotes = activeNotes.filter((_, i) => i !== idx);
        const nextPinned = pinnedNotes.filter((p) => p.trim().toLowerCase() !== removed.trim().toLowerCase());
        await save(nextNotes, nextPinned, archivedNotes, localNotes);
    };

    const restoreArchived = async (archIdx) => {
        const note = archivedNotes[archIdx];
        const nextArchived = archivedNotes.filter((_, i) => i !== archIdx);
        const nextNotes = [...activeNotes, note];
        const nextPinned = hasNote(pinnedNotes, note) ? pinnedNotes : [...pinnedNotes, note];
        setReplacingArchIdx(null);
        await save(nextNotes, nextPinned, nextArchived, localNotes);
    };

    const replaceActiveWithArchived = async (archIdx, activeIdx) => {
        const incoming = archivedNotes[archIdx];
        const displaced = activeNotes[activeIdx];
        const nextNotes = activeNotes.map((n, i) => (i === activeIdx ? incoming : n));
        const nextPinned = [
            ...pinnedNotes.filter((p) => p.trim().toLowerCase() !== displaced.trim().toLowerCase()),
            incoming,
        ];
        const nextArchived = [
            displaced,
            ...archivedNotes.filter((_, i) => i !== archIdx),
        ];
        setReplacingArchIdx(null);
        await save(nextNotes, nextPinned, nextArchived, localNotes);
    };

    const deleteArchived = async (archIdx) => {
        const nextArchived = archivedNotes.filter((_, i) => i !== archIdx);
        setReplacingArchIdx(null);
        await save(activeNotes, pinnedNotes, nextArchived, localNotes);
    };

    const clearArchived = async () => {
        setReplacingArchIdx(null);
        await save(activeNotes, pinnedNotes, [], localNotes);
    };

    const input = `text-xs px-2 py-1 rounded border ${theme.border} ${theme.bgSecondary} ${theme.text} flex-1 outline-none`;

    return (
        <div className="flex flex-col gap-1.5">
            {(title || activeNotes.length > 0) && (
                <div className="flex items-center justify-between gap-2">
                    <span className={`text-[10px] font-bold ${theme.textMuted}`}>
                        {title} ({activeNotes.length}/{maxNotes})
                        {localActive > 0 ? ` · ${localActive} Local` : ''}
                    </span>
                    {unpinnedCount >= 2 && (
                        canCompact ? (
                            <button
                                type="button"
                                disabled={busy}
                                aria-label={`Compact ${title}`}
                                onClick={() => onCompact(scopeKind, scopeId)}
                                className="text-[10px] text-blue-500 underline shrink-0 disabled:opacity-40"
                            >
                                Compact
                            </button>
                        ) : helperAvailable && !helperLocal && localUnpinned >= 2 && unpinnedCount - localUnpinned < 2 ? (
                            <span
                                className={`text-[10px] ${theme.textMuted}`}
                                title="Includes notes from a local model chat; configure a local helper model to compact."
                            >
                                Local-only (cloud compact off)
                            </span>
                        ) : null
                    )}
                </div>
            )}

            {message && <Refusal role="status" message={message} className={`text-[11px] ${theme.textMuted}`} />}

            {activeNotes.length > 0 && (
                <ul aria-label={listLabel} className="flex flex-col gap-1">
                    {activeNotes.map((note, idx) => {
                        const isPinned = hasNote(pinnedNotes, note);
                        const isEditing = editingIdx === idx;
                        return (
                            <li key={`${idx}-${note}`} className="flex items-center justify-between gap-2 text-xs">
                                {isEditing ? (
                                    <div className="flex items-center gap-1.5 flex-1">
                                        <input
                                            type="text"
                                            aria-label={`Edit note ${idx + 1}`}
                                            maxLength={noteMaxChars}
                                            value={editDraft}
                                            onChange={(e) => setEditDraft(e.target.value)}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') { e.preventDefault(); commitEdit(idx); }
                                                if (e.key === 'Escape') { e.preventDefault(); setEditingIdx(null); }
                                            }}
                                            className={input}
                                        />
                                        <button
                                            type="button"
                                            disabled={busy || !editDraft.trim()}
                                            onClick={() => commitEdit(idx)}
                                            className="text-[10px] font-bold text-blue-500 underline shrink-0 disabled:opacity-40"
                                        >
                                            Save
                                        </button>
                                        <button
                                            type="button"
                                            disabled={busy}
                                            onClick={() => setEditingIdx(null)}
                                            className={`text-[10px] underline shrink-0 ${theme.textMuted}`}
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <span className={`${theme.textSecondary} break-words`}>
                                            • {note}
                                            {hasNote(localNotes, note) && <LocalBadge />}
                                            {isPinned && (
                                                <span className="ml-1.5 px-1 py-0.2 rounded text-[9px] font-bold uppercase tracking-wide bg-amber-500/15 text-amber-500">
                                                    Pinned
                                                </span>
                                            )}
                                        </span>
                                        <div className="flex items-center gap-2 shrink-0">
                                            {hasNote(localNotes, note) && (
                                                <ReleaseButton note={note} busy={busy} onClick={() => release(note)} />
                                            )}
                                            <button
                                                type="button"
                                                disabled={busy}
                                                aria-label={`${isPinned ? 'Unpin' : 'Pin'} ${note}`}
                                                onClick={() => togglePin(note)}
                                                className={`text-[10px] underline ${isPinned ? 'text-amber-500' : theme.textMuted}`}
                                            >
                                                {isPinned ? 'Unpin' : 'Pin'}
                                            </button>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                aria-label={`Edit ${note}`}
                                                onClick={() => startEdit(idx)}
                                                className="text-[10px] text-blue-500 underline"
                                            >
                                                Edit
                                            </button>
                                            <button
                                                type="button"
                                                disabled={busy}
                                                aria-label={`Remove ${note}`}
                                                onClick={() => removeActive(idx)}
                                                className="text-[10px] text-red-500 underline"
                                            >
                                                Remove
                                            </button>
                                        </div>
                                    </>
                                )}
                            </li>
                        );
                    })}
                </ul>
            )}

            {archivedNotes.length > 0 && (
                <div className="flex flex-col gap-1 pt-1">
                    <div className="flex items-center justify-between gap-2">
                        <button
                            type="button"
                            aria-expanded={showArchived}
                            onClick={() => { setShowArchived((v) => !v); setReplacingArchIdx(null); }}
                            className={`text-[10px] font-bold ${theme.textMuted} hover:underline text-left`}
                        >
                            {showArchived ? '▾' : '▸'} Inactive notes ({archivedNotes.length}) — not sent to AI
                        </button>
                        {showArchived && archivedNotes.length > 1 && (
                            <button
                                type="button"
                                disabled={busy}
                                onClick={clearArchived}
                                className="text-[10px] text-red-500 underline shrink-0"
                            >
                                Clear inactive
                            </button>
                        )}
                    </div>
                    {showArchived && (
                        <ul aria-label={`${title} inactive notes`} className="flex flex-col gap-1.5 pl-2 border-l border-slate-500/20">
                            {archivedNotes.map((note, archIdx) => (
                                <li key={`${archIdx}-${note}`} className="flex flex-col gap-1 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className={`${theme.textMuted} break-words`}>
                                            • {note}
                                            {hasNote(localNotes, note) && <LocalBadge />}
                                        </span>
                                        <div className="flex items-center gap-2 shrink-0">
                                            {hasNote(localNotes, note) && (
                                                <ReleaseButton note={note} busy={busy} onClick={() => release(note)} />
                                            )}
                                            {!isFull && (
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    aria-label={`Restore ${note}`}
                                                    onClick={() => restoreArchived(archIdx)}
                                                    className="text-[10px] text-emerald-500 underline"
                                                >
                                                    Restore
                                                </button>
                                            )}
                                            {activeNotes.length > 0 && (
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    aria-label={`Replace an active note with ${note}`}
                                                    onClick={() => setReplacingArchIdx(replacingArchIdx === archIdx ? null : archIdx)}
                                                    className="text-[10px] text-blue-500 underline"
                                                >
                                                    {replacingArchIdx === archIdx ? 'Cancel' : 'Replace…'}
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                disabled={busy}
                                                aria-label={`Delete inactive ${note}`}
                                                onClick={() => deleteArchived(archIdx)}
                                                className="text-[10px] text-red-500 underline"
                                            >
                                                Delete
                                            </button>
                                        </div>
                                    </div>
                                    {replacingArchIdx === archIdx && (
                                        <div className={`flex flex-col gap-1 p-1.5 rounded border ${theme.border} ${theme.bgSecondary}`}>
                                            <span className={`text-[10px] font-bold ${theme.textMuted}`}>
                                                Choose an active note to swap with:
                                            </span>
                                            {activeNotes.map((activeNote, activeIdx) => (
                                                <button
                                                    key={`${activeIdx}-${activeNote}`}
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={() => replaceActiveWithArchived(archIdx, activeIdx)}
                                                    className={`text-left text-[11px] px-1.5 py-0.5 rounded hover:bg-blue-500/15 ${theme.textSecondary}`}
                                                >
                                                    Swap with: {activeNote}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            )}
        </div>
    );
}

/**
 * Settings -> Chat -> Personalization & memory.
 * Only fetches `/v1/me/memory` when `canChat` is truthy so signed-out views and
 * non-chat principals never fire a 401/403 request.
 */
export function PersonalizationSection({ theme, apiHost, apiPort, canChat }) {
    const [data, setData] = useState(null);
    const [busy, setBusy] = useState(false);
    const [draftNote, setDraftNote] = useState('');
    // What came of the last press, and where to say it: in the card with that key, beside Clear all, or under the box.
    const [status, setStatus] = useState({ text: '', at: 'top' });
    const say = (text, at) => setStatus({ text, at });
    const saidAt = (at) => (status.at === at ? status.text : '');

    useEffect(() => {
        if (!canChat) return undefined;
        let cancelled = false;
        (async () => {
            try {
                const res = await apiFetch(apiHost, apiPort, '/v1/me/memory');
                if (!res.ok) return;
                const body = await res.json();
                if (!cancelled) setData(body);
            } catch { /* stay hidden when offline */ }
        })();
        return () => { cancelled = true; };
    }, [apiHost, apiPort, canChat]);

    if (!canChat || !data) return null;

    const maxNotes = data.maxNotesPerScope || 8;
    const noteMaxChars = data.noteMaxChars || 150;

    /** One change to the memory. Resolves to whether it was saved; if not, the reason is shown. */
    const change = async (path, method, body, at) => {
        setBusy(true);
        say('', at);
        try {
            const res = await apiFetch(apiHost, apiPort, path, body === undefined ? { method } : {
                method,
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(body),
            });
            if (!res.ok) {
                say(await describeRefusal(res), at);
                return false;
            }
            setData(await res.json());
            return true;
        } catch {
            say('The server could not be reached.', at);
            return false;
        } finally {
            setBusy(false);
        }
    };

    const toggle = () => change('/v1/me/memory/settings', 'PUT', { enabled: !data.enabled }, 'top');

    // JSON drops the keys left undefined, and the server then keeps what it has.
    const saveNotes = (scopeKind, scopeId, notes, pinned, archived, local, at = `${scopeKind}:${scopeId}`) => change(
        '/v1/me/memory/notes', 'PUT', { scopeKind, scopeId, notes, pinned, archived, local }, at,
    );

    const compactScope = async (scopeKind, scopeId) => {
        const at = `${scopeKind}:${scopeId}`;
        setBusy(true);
        say('', at);
        try {
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory/compact', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scopeKind, scopeId }),
            });
            const body = await res.json().catch(() => ({}));
            if (res.ok) {
                setData(body);
                const done = body.compacted ? 'Notes compacted.' : 'Nothing redundant to compact.';
                say(body.partial ? 'Some notes were compacted. The remaining notes could not be processed and were kept.' : body.localSkipped
                    ? `${done} Local notes were left as they are: no local helper model is set up.`
                    : done, at);
            } else {
                // Refusals are {detail: {error, message}}; older shapes put a string in detail.
                const detail = body.detail;
                const message = (detail && typeof detail === 'object' ? detail.message : detail) || body.message;
                say(typeof message === 'string' && message ? message : 'Could not compact notes.', at);
                if (detail && typeof detail === 'object' && detail.error === 'changed') {
                    const fresh = await apiFetch(apiHost, apiPort, '/v1/me/memory');
                    if (fresh.ok) setData(await fresh.json());
                }
            }
        } finally {
            setBusy(false);
        }
    };

    const addGlobalNote = async () => {
        const trimmed = draftNote.trim();
        if (!trimmed) return;
        const nextNotes = [...(data.global || []), trimmed];
        // User-added notes are pinned by default so auto-learning never pushes them out.
        const nextPinned = hasNote(data.globalPinned, trimmed)
            ? (data.globalPinned || [])
            : [...(data.globalPinned || []), trimmed];
        if (await saveNotes('global', '', nextNotes, nextPinned, data.globalArchived, data.globalLocal, 'top')) setDraftNote('');
    };

    const clearAll = () => {
        if (!window.confirm("Clear everything the assistant remembers about you? This can't be undone.")) return;
        change('/v1/me/memory', 'DELETE', undefined, 'all');
    };

    const box = `p-2.5 rounded-lg border ${theme.border} ${theme.bgTertiary}`;
    const input = `text-xs p-2 rounded-lg border ${theme.border} ${theme.bgSecondary} ${theme.text} flex-1 outline-none`;
    const hasGlobal = (data.global?.length || 0) > 0 || (data.globalArchived?.length || 0) > 0;
    const hasAny = hasGlobal || (data.scopes?.length || 0) > 0;

    return (
        <div className="flex flex-col gap-2">
            <span className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>
                Personalization &amp; learning memory
            </span>
            <div className={`flex flex-col gap-2.5 ${box}`}>
                <label className="flex items-center justify-between gap-3 cursor-pointer">
                    <span className="text-xs font-bold">Learn from my conversations</span>
                    <input
                        type="checkbox"
                        aria-label="Learn from my conversations"
                        checked={Boolean(data.enabled)}
                        disabled={busy}
                        onChange={toggle}
                        className="accent-blue-500 w-4 h-4"
                    />
                </label>
                <p className={`text-[10px] leading-relaxed ${theme.textMuted}`}>
                    Adaptive profiles remember up to {maxNotes} active notes per card. Pinned notes stay protected;
                    older notes pushed out move to Inactive so you can restore or swap them back anytime.
                    Notes learned in chats on your own server's models are marked Local and are never shown to cloud models.
                </p>
                {Array.isArray(data.adaptiveProfiles) && (
                    <p className={`text-[10px] leading-relaxed ${theme.textMuted}`}>
                        {data.adaptiveProfiles.length === 0
                            ? 'None of your assistants learn yet. Notes you add here are kept, but no chat uses them until an administrator turns on "Learn and adapt to each person" for a profile.'
                            : `Used in chats with: ${data.adaptiveProfiles.map((p) => p.name).join(', ')}`}
                    </p>
                )}

                <div className="flex gap-2">
                    <input
                        type="text"
                        aria-label="Add a preference note"
                        maxLength={noteMaxChars}
                        placeholder="e.g. Prefer plain English and step-by-step examples"
                        value={draftNote}
                        onChange={(e) => setDraftNote(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addGlobalNote(); } }}
                        className={input}
                    />
                    <button
                        type="button"
                        disabled={busy || !draftNote.trim()}
                        onClick={addGlobalNote}
                        className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-bold disabled:opacity-40"
                    >
                        Add
                    </button>
                </div>

                {saidAt('top') && <Refusal role="status" message={saidAt('top')} className={`text-[11px] ${theme.textMuted}`} />}

                {hasGlobal && (
                    <ScopeMemoryCard
                        title="Global preferences"
                        listLabel="Saved preferences"
                        scopeKind="global"
                        scopeId=""
                        notes={data.global}
                        pinned={data.globalPinned}
                        archived={data.globalArchived}
                        local={data.globalLocal}
                        helperAvailable={Boolean(data.helperAvailable)}
                        helperLocal={Boolean(data.helperLocal)}
                        canCompact={Boolean(data.globalCanCompact)}
                        maxNotes={maxNotes}
                        noteMaxChars={noteMaxChars}
                        busy={busy}
                        theme={theme}
                        message={saidAt('global:')}
                        onSave={saveNotes}
                        onCompact={compactScope}
                    />
                )}

                {(data.scopes || []).map((s) => (
                    <div key={`${s.scopeKind}:${s.scopeId}`} className="pt-1.5 border-t border-slate-500/20">
                        <ScopeMemoryCard
                            title={scopeTitle(s)}
                            listLabel={`${s.scopeKind} notes`}
                            scopeKind={s.scopeKind}
                            scopeId={s.scopeId}
                            notes={s.notes}
                            pinned={s.pinned}
                            archived={s.archived}
                            local={s.local}
                            helperAvailable={Boolean(data.helperAvailable)}
                            helperLocal={Boolean(data.helperLocal)}
                            canCompact={Boolean(s.canCompact)}
                            maxNotes={maxNotes}
                            noteMaxChars={noteMaxChars}
                            busy={busy}
                            theme={theme}
                            message={saidAt(`${s.scopeKind}:${s.scopeId}`)}
                            onSave={saveNotes}
                            onCompact={compactScope}
                        />
                    </div>
                ))}

                {saidAt('all') && <Refusal role="status" message={saidAt('all')} className={`text-[11px] ${theme.textMuted}`} />}
                {hasAny && (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={clearAll}
                        className="self-start text-[11px] font-bold text-red-500 underline"
                    >
                        Clear all saved memory
                    </button>
                )}
            </div>
        </div>
    );
}
