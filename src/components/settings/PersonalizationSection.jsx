import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';

function hasNote(list, note) {
    const key = (note || '').trim().toLowerCase();
    return (list || []).some((n) => (n || '').trim().toLowerCase() === key);
}

function ScopeMemoryCard({
    title,
    listLabel,
    scopeKind,
    scopeId,
    notes,
    pinned,
    archived,
    localOnly,
    canCompact,
    maxNotes,
    noteMaxChars,
    busy,
    theme,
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
    const unpinnedCount = activeNotes.filter((n) => !hasNote(pinnedNotes, n)).length;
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
        setEditingIdx(null);
        await onSave(scopeKind, scopeId, nextNotes, nextPinned, archivedNotes);
    };

    const togglePin = async (note) => {
        const nextPinned = hasNote(pinnedNotes, note)
            ? pinnedNotes.filter((p) => p.trim().toLowerCase() !== note.trim().toLowerCase())
            : [...pinnedNotes, note];
        await onSave(scopeKind, scopeId, activeNotes, nextPinned, archivedNotes);
    };

    const removeActive = async (idx) => {
        const removed = activeNotes[idx];
        const nextNotes = activeNotes.filter((_, i) => i !== idx);
        const nextPinned = pinnedNotes.filter((p) => p.trim().toLowerCase() !== removed.trim().toLowerCase());
        await onSave(scopeKind, scopeId, nextNotes, nextPinned, archivedNotes);
    };

    const restoreArchived = async (archIdx) => {
        const note = archivedNotes[archIdx];
        const nextArchived = archivedNotes.filter((_, i) => i !== archIdx);
        const nextNotes = [...activeNotes, note];
        const nextPinned = hasNote(pinnedNotes, note) ? pinnedNotes : [...pinnedNotes, note];
        setReplacingArchIdx(null);
        await onSave(scopeKind, scopeId, nextNotes, nextPinned, nextArchived);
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
        await onSave(scopeKind, scopeId, nextNotes, nextPinned, nextArchived);
    };

    const deleteArchived = async (archIdx) => {
        const nextArchived = archivedNotes.filter((_, i) => i !== archIdx);
        setReplacingArchIdx(null);
        await onSave(scopeKind, scopeId, activeNotes, pinnedNotes, nextArchived);
    };

    const clearArchived = async () => {
        setReplacingArchIdx(null);
        await onSave(scopeKind, scopeId, activeNotes, pinnedNotes, []);
    };

    const input = `text-xs px-2 py-1 rounded border ${theme.border} ${theme.bgSecondary} ${theme.text} flex-1 outline-none`;

    return (
        <div className="flex flex-col gap-1.5">
            {(title || activeNotes.length > 0) && (
                <div className="flex items-center justify-between gap-2">
                    <span className={`text-[10px] font-bold ${theme.textMuted}`}>
                        {title} ({activeNotes.length}/{maxNotes})
                        {localOnly ? ' · local-only' : ''}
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
                        ) : localOnly ? (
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
                                            {isPinned && (
                                                <span className="ml-1.5 px-1 py-0.2 rounded text-[9px] font-bold uppercase tracking-wide bg-amber-500/15 text-amber-500">
                                                    Pinned
                                                </span>
                                            )}
                                        </span>
                                        <div className="flex items-center gap-2 shrink-0">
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
                                        <span className={`${theme.textMuted} break-words`}>• {note}</span>
                                        <div className="flex items-center gap-2 shrink-0">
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
    const [statusMsg, setStatusMsg] = useState('');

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

    const toggle = async () => {
        setBusy(true);
        setStatusMsg('');
        try {
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory/settings', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled: !data.enabled }),
            });
            if (res.ok) setData(await res.json());
        } finally {
            setBusy(false);
        }
    };

    const saveNotes = async (scopeKind, scopeId, notes, pinned = undefined, archived = undefined) => {
        setBusy(true);
        setStatusMsg('');
        try {
            const payload = { scopeKind, scopeId, notes };
            if (pinned !== undefined) payload.pinned = pinned;
            if (archived !== undefined) payload.archived = archived;
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory/notes', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
            });
            if (res.ok) setData(await res.json());
        } finally {
            setBusy(false);
        }
    };

    const compactScope = async (scopeKind, scopeId) => {
        setBusy(true);
        setStatusMsg('');
        try {
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory/compact', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scopeKind, scopeId }),
            });
            const body = await res.json().catch(() => ({}));
            if (res.ok) {
                setData(body);
                setStatusMsg(body.compacted ? 'Notes compacted.' : 'Nothing redundant to compact.');
            } else {
                setStatusMsg(body.detail || body.message || 'Could not compact notes.');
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
        await saveNotes('global', '', nextNotes, nextPinned, data.globalArchived);
        setDraftNote('');
    };

    const clearAll = async () => {
        setBusy(true);
        setStatusMsg('');
        try {
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory', { method: 'DELETE' });
            if (res.ok) setData(await res.json());
        } finally {
            setBusy(false);
        }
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
                    Local model chats never send memory updates to cloud models.
                </p>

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

                {statusMsg && (
                    <p role="status" className={`text-[11px] ${theme.textMuted}`}>
                        {statusMsg}
                    </p>
                )}

                {hasGlobal && (
                    <ScopeMemoryCard
                        title="Global preferences"
                        listLabel="Saved preferences"
                        scopeKind="global"
                        scopeId=""
                        notes={data.global}
                        pinned={data.globalPinned}
                        archived={data.globalArchived}
                        localOnly={Boolean(data.globalLocalOnly)}
                        canCompact={Boolean(data.globalCanCompact)}
                        maxNotes={maxNotes}
                        noteMaxChars={noteMaxChars}
                        busy={busy}
                        theme={theme}
                        onSave={saveNotes}
                        onCompact={compactScope}
                    />
                )}

                {(data.scopes || []).map((s) => (
                    <div key={`${s.scopeKind}:${s.scopeId}`} className="pt-1.5 border-t border-slate-500/20">
                        <ScopeMemoryCard
                            title={`${s.scopeKind === 'project' ? 'Project progress' : 'Profile progress'} (${s.scopeId.slice(0, 8)})`}
                            listLabel={`${s.scopeKind} notes`}
                            scopeKind={s.scopeKind}
                            scopeId={s.scopeId}
                            notes={s.notes}
                            pinned={s.pinned}
                            archived={s.archived}
                            localOnly={Boolean(s.localOnly)}
                            canCompact={Boolean(s.canCompact)}
                            maxNotes={maxNotes}
                            noteMaxChars={noteMaxChars}
                            busy={busy}
                            theme={theme}
                            onSave={saveNotes}
                            onCompact={compactScope}
                        />
                    </div>
                ))}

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
