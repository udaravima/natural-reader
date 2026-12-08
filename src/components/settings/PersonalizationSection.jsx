import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';

/**
 * Settings -> Chat -> Personalization & memory.
 * Only fetches `/v1/me/memory` when `canChat` is truthy so signed-out views and
 * non-chat principals never fire a 401/403 request.
 */
export function PersonalizationSection({ theme, apiHost, apiPort, canChat }) {
    const [data, setData] = useState(null);
    const [busy, setBusy] = useState(false);
    const [draftNote, setDraftNote] = useState('');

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

    const toggle = async () => {
        setBusy(true);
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

    const saveNotes = async (scopeKind, scopeId, notes) => {
        setBusy(true);
        try {
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory/notes', {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ scopeKind, scopeId, notes }),
            });
            if (res.ok) setData(await res.json());
        } finally {
            setBusy(false);
        }
    };

    const addGlobalNote = async () => {
        const trimmed = draftNote.trim();
        if (!trimmed) return;
        await saveNotes('global', '', [...(data.global || []), trimmed]);
        setDraftNote('');
    };

    const clearAll = async () => {
        setBusy(true);
        try {
            const res = await apiFetch(apiHost, apiPort, '/v1/me/memory', { method: 'DELETE' });
            if (res.ok) setData(await res.json());
        } finally {
            setBusy(false);
        }
    };

    const box = `p-2.5 rounded-lg border ${theme.border} ${theme.bgTertiary}`;
    const input = `text-xs p-2 rounded-lg border ${theme.border} ${theme.bgSecondary} ${theme.text} flex-1 outline-none`;
    const hasAny = (data.global?.length || 0) > 0 || (data.scopes?.length || 0) > 0;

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
                    Adaptive profiles (such as a Tutor) remember your preferences and learning progress across chats.
                    Local model chats never send memory updates to cloud models.
                </p>

                <div className="flex gap-2">
                    <input
                        type="text"
                        aria-label="Add a preference note"
                        maxLength={data.noteMaxChars || 150}
                        placeholder="e.g. Prefer step-by-step examples and visual diagrams"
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

                {(data.global?.length || 0) > 0 && (
                    <ul aria-label="Saved preferences" className="flex flex-col gap-1">
                        {data.global.map((note, idx) => (
                            <li key={`${idx}-${note}`} className="flex items-center justify-between gap-2 text-xs">
                                <span className={theme.textSecondary}>• {note}</span>
                                <button
                                    type="button"
                                    disabled={busy}
                                    aria-label={`Remove ${note}`}
                                    onClick={() => saveNotes('global', '', data.global.filter((_, i) => i !== idx))}
                                    className="text-[10px] text-red-500 underline shrink-0"
                                >
                                    Remove
                                </button>
                            </li>
                        ))}
                    </ul>
                )}

                {(data.scopes || []).map((s) => (
                    <div key={`${s.scopeKind}:${s.scopeId}`} className="flex flex-col gap-1 pt-1 border-t border-slate-500/20">
                        <span className={`text-[10px] font-bold ${theme.textMuted}`}>
                            {s.scopeKind === 'project' ? 'Project progress' : 'Profile progress'} ({s.scopeId.slice(0, 8)})
                        </span>
                        {s.notes.map((note, idx) => (
                            <div key={`${idx}-${note}`} className="flex items-center justify-between gap-2 text-xs">
                                <span className={theme.textSecondary}>• {note}</span>
                                <button
                                    type="button"
                                    disabled={busy}
                                    aria-label={`Remove ${note}`}
                                    onClick={() => saveNotes(s.scopeKind, s.scopeId, s.notes.filter((_, i) => i !== idx))}
                                    className="text-[10px] text-red-500 underline shrink-0"
                                >
                                    Remove
                                </button>
                            </div>
                        ))}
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
