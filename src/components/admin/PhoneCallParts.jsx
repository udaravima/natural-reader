import { useCallback, useEffect, useRef, useState } from 'react';
import { formatClock, formatMoment } from '../../lib/zoneFormat';
import { END_REASONS, WARNING, lengthText, plural, profileLabel } from '../../lib/phoneCalls';

/**
 * What the phone screens share: the admin console's line editor and Calls section, and the line managers' Phone lines
 * page. A call's facts in words, its transcript with the timings of each turn, the Refresh control, the line's calls
 * list, "Hear the welcome" and the line's attachment in words. (Their constants and checks are in lib/phoneCalls.)
 */

const ACCESS_WORDS = { anyone: 'Anyone may call', verified: 'Verified users only' };

/** Shared by administrators and line managers. Empty assignment lists stay closed. */
export function LineRouting({ line, form, set, theme, busy, api }) {
  const [profiles, setProfiles] = useState([]);
  const standalone = !!line && !line.project && form.routing !== 'fixed';
  useEffect(() => {
    if (!standalone) return;
    let closed = false;
    api.profiles().then((items) => { if (!closed) setProfiles(items); }).catch(() => {});
    return () => { closed = true; };
  }, [api, standalone]);
  if (!line || line.project) return null;
  return (
    <div className="flex flex-col gap-1 text-xs">
      <label className="flex flex-col gap-1">
        Line mode
        <select className={`rounded border px-2 py-1 ${theme.bg} ${theme.text} ${theme.border}`}
          value={form.routing} disabled={busy || !!line.assignedProjects?.length}
          onChange={(e) => set({ routing: e.target.value, enabled: false })}>
          <option value="fixed">Single project</option>
          <option value="assigned">Assigned projects · verified callers</option>
          <option value="general">General chat · verified callers</option>
        </select>
      </label>
      <p className={theme.textSecondary}>
        {line.assignedProjects?.length ? 'Remove assignments on the projects’ Phone tabs to change line mode.'
          : form.routing === 'general' ? 'No project required. Callers sign in with their phone ID and PIN.'
          : form.routing === 'assigned' ? 'Save, then assign this line from each project’s Phone tab. Callers choose from their memberships on this line.'
            : "No project yet. A manager who maintains a project puts it on this line from the project's page."}
      </p>
      {standalone && (
        <label className="flex flex-col gap-1">
          Answers as
          <select value={form.lineProfile} onChange={(e) => set({ lineProfile: e.target.value })}
            className={`rounded border px-2 py-1 ${theme.bg} ${theme.text} ${theme.border}`} disabled={busy}>
            <option value="default">Default profile</option>
            {line.profile && !profiles.some((p) => p.id === line.profile.id) &&
              <option value={line.profile.id}>{profileLabel(line.profile)}</option>}
            {profiles.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </label>
      )}
    </div>
  );
}

/** The project on a line, who may call it and who answers: read-only. A project gets on a line from its own page. */
export function AttachmentLine({ theme, line }) {
  if (!line.project && line.routing === 'general') {
    return <p className="text-xs">General chat · Verified users only</p>;
  }
  if (!line.project && line.routing === 'assigned') {
    return <p className="text-xs">Assigned projects · {line.assignedProjects?.map((p) => p.name).join(', ') || 'None yet'}</p>;
  }
  if (!line.project) {
    return (
      <p className={`text-[10px] ${theme.textSecondary}`}>
        No project yet. A manager who maintains a project puts it on this line from the project&apos;s page.
      </p>
    );
  }
  return (
    <>
      <p className={`text-xs ${theme.text}`}>
        {`${line.project.name} · ${ACCESS_WORDS[line.access] ?? line.access} · answers as ${line.profile?.name ? profileLabel(line.profile) : 'Default profile'}`}
      </p>
      {!!line.assignedProjects?.length && <p className="text-xs">Also assigned to {line.assignedProjects.map((p) => p.name).join(', ')}</p>}
      {line.access === 'anyone' && <p className="text-[10px] text-amber-500">{WARNING}</p>}
    </>
  );
}


// A turn's error (server/phone/call.py: the stats entry's `error`), in words; any other code is a failed answer.
// `hearing` (a clip the recognizer failed on) is no turn's error: that entry reads "Not heard".
const TURN_ERRORS = { voice: 'a sentence was skipped', empty: 'said nothing' };
const errorWords = (error) => TURN_ERRORS[error] ?? 'the answer failed';
// What an empty reply reads, by what happened to that message: still being written, failed before any text, or cut
// off (the caller cut in or hung up first).
const emptyReply = (status) => (status === 'streaming' ? '…' : status === 'error' ? '(no answer)' : '(cut off before answering)');
const replyText = (m) => m.content || (m.role === 'assistant' ? emptyReply(m.status) : '');

/** Seconds since the call began, as m:ss. */
const clock = (seconds) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** A stats entry's seconds from the caller stopping to `at`, to one place; null when either is missing. The entry's
 * times are seconds since the call started; first sound is first_audio_at - stopped_at (Talk's firstSound), heard
 * after is heard_at - stopped_at (the recognizer's answer). */
function since(s, at) {
  return typeof at === 'number' && typeof s.stopped_at === 'number' ? (at - s.stopped_at).toFixed(1) : null;
}

/** "first sound 2.8 s · heard after 1.3 s", then the error in words: what a reply's timing line says. */
function replyTiming(s) {
  const firstSound = since(s, s.first_audio_at);
  const heard = since(s, s.heard_at);
  return [
    firstSound !== null && `first sound ${firstSound} s`,
    heard !== null && `heard after ${heard} s`,
    s.error && errorWords(s.error),
  ].filter(Boolean).join(' · ');
}

/**
 * Calls recorded before message ids: one line per stats entry, "Turn n: first sound X.X s · heard after Y.Y s", then
 * its error in words. A clip the recognizer failed on is no turn, so it has no number: it reads "Not heard", with the
 * first sound of the "sorry" it got, if it got one. Turns are numbered 1, 2, 3, so a call with 3 turns never shows
 * "Turn 4". (A turn whose claim failed, error `begin`, is numbered: the caller asked, and heard "sorry". The call
 * list's turn count leaves it out.) Other keys (`babble`) are ignored.
 */
function turnLines(stats) {
  let n = 0;
  return stats.map((s) => {
    if (s.error === 'hearing') {
      const firstSound = since(s, s.first_audio_at);
      return firstSound === null ? 'Not heard' : `Not heard: first sound ${firstSound} s`;
    }
    n += 1;
    return `Turn ${n}: ${replyTiming(s)}`;
  });
}

const hasIds = (stats) => stats.some((s) => 'user_message_id' in s);

/**
 * The transcript's rows, in order, each `{ key, kind, text, note }`. A turn's timings sit beside the messages it made,
 * found by their ids (R21.2); counting turns against messages would drift on a misheard clip, a failed claim or an
 * interruption. The caller's line notes when the caller stopped (m:ss since the call began), the line's reply its first
 * sound and when it was heard. An entry with no messages (a clip the recognizer failed on, or a claim that failed)
 * is a row of its own at its time, placed before the first message of a later turn.
 */
function rowsOf(messages, stats) {
  const byUser = new Map();
  const byReply = new Map();
  const alone = [];
  for (const s of stats) {
    if (s.user_message_id) byUser.set(s.user_message_id, s);
    if (s.assistant_message_id) byReply.set(s.assistant_message_id, s);
    if (!s.user_message_id && !s.assistant_message_id) alone.push(s);
  }
  alone.sort((a, b) => (a.stopped_at ?? 0) - (b.stopped_at ?? 0));
  const aloneRow = (s, i) => ({
    key: `alone-${i}`, kind: 'alone',
    // no messages and no error: the caller cut in before the claim landed, nothing failed
    text: s.error === 'hearing' ? `Not heard at ${clock(s.stopped_at ?? 0)}`
      : `At ${clock(s.stopped_at ?? 0)}: ${s.error ? errorWords(s.error) : 'cut in before the answer began'}`,
  });
  const rows = [];
  let next = 0;
  const flushBefore = (time) => {
    while (next < alone.length && (alone[next].stopped_at ?? 0) < time) { rows.push(aloneRow(alone[next], next)); next += 1; }
  };
  for (const m of messages) {
    const turn = m.role === 'user' ? byUser.get(m.id) : byReply.get(m.id);
    if (turn) flushBefore(turn.stopped_at ?? 0);
    const note = !turn ? null : (m.role === 'user'
      ? (typeof turn.stopped_at === 'number' ? `at ${clock(turn.stopped_at)}` : null)
      : (replyTiming(turn) || null));
    rows.push({ key: m.id, kind: m.role, text: replyText(m), note });
  }
  flushBefore(Infinity);
  return rows;
}

/** A call's transcript: the messages, with each turn's timing beside them, or, for a call recorded before message ids,
 * the messages and then the separate list of timings. A call in progress has no timings yet. */
export function CallTranscript({ theme, messages, stats }) {
  const list = Array.isArray(stats) ? stats : [];
  if (!hasIds(list)) {
    return (
      <div data-testid="phone-transcript" className="flex flex-col gap-1 pl-2">
        {messages.map((m) => (
          <p key={m.id} data-testid="phone-row">
            <span className={`font-bold ${theme.textSecondary}`}>{m.role === 'user' ? 'Caller' : 'Line'}: </span>
            <span>{replyText(m)}</span>
          </p>
        ))}
        {list.length > 0 && (
          <ul data-testid="phone-turn-timings" aria-label="Timings per turn" className={`flex flex-col text-[10px] ${theme.textMuted}`}>
            {turnLines(list).map((text, i) => <li key={i}>{text}</li>)}
          </ul>
        )}
      </div>
    );
  }
  return (
    <div data-testid="phone-transcript" className="flex flex-col gap-1 pl-2">
      {rowsOf(messages, list).map((r) => (
        r.kind === 'alone' ? (
          <p key={r.key} data-testid="phone-row" className={`text-[10px] ${theme.textMuted}`}>{r.text}</p>
        ) : (
          <p key={r.key} data-testid="phone-row">
            <span className={`font-bold ${theme.textSecondary}`}>{r.kind === 'user' ? 'Caller' : 'Line'}: </span>
            <span>{r.text}</span>
            {r.note && <span className={`ml-2 text-[10px] ${theme.textMuted}`}>{r.note}</span>}
          </p>
        )
      ))}
    </div>
  );
}

/** Refresh, which says it is working ("Refreshing…", disabled) and, when it is done, when the list was last read. */
export function RefreshControl({ onRefresh, busy, updatedAt, zone, theme }) {
  return (
    <>
      <button type="button" onClick={onRefresh} disabled={busy} className="min-h-11 md:min-h-0 underline text-[10px]">
        {busy ? 'Refreshing…' : 'Refresh'}
      </button>
      {updatedAt && <span className={`text-[10px] ${theme?.textMuted ?? ''}`}>{`Updated ${formatClock(updatedAt, zone)}`}</span>}
    </>
  );
}

/** One call's facts on a row: when it began, how long, why it ended, turns and the slowest first sound. */
export function CallFacts({ call: c, zone }) {
  return (
    <>
      {c.caller && <span className="font-bold">{`${c.caller.name || 'A member'} · verified`}</span>}
      <span>{formatMoment(c.startedAt, zone)}</span>
      {c.endedAt && <span>{lengthText(c.lengthS)}</span>}
      <span>{c.endedAt ? (END_REASONS[c.endReason] ?? c.endReason) : (c.inProgress === false ? 'never finished' : 'in progress')}</span>
      {/* the turn count and the timings are written at hang-up: while the call goes on they would read 0 */}
      {(c.endedAt || c.inProgress === false) && <span>{plural(c.turns, 'turn')}</span>}
      {c.slowestFirstSoundS != null && (c.endedAt || c.inProgress === false) && <span>{`slowest ${c.slowestFirstSoundS} s`}</span>}
    </>
  );
}

/** What a verified call's row says in place of a transcript: its words are its caller's own chat, never the line's. */
export function CallNote({ theme, call: c }) {
  if (!c.caller) return null;
  return (
    <p className={`text-[10px] ${theme.textMuted}`}>
      {`Only ${c.caller.name || 'the caller'} can read this call, in their own chat history.`}
    </p>
  );
}

/**
 * "Hear the welcome": plays the saved welcome from the server (the clip as callers hear it). Only for a saved line
 * whose welcome and voice are unchanged in the form, since the clip is what was saved (R12.5). `api.greeting(id)`
 * resolves to the WAV Blob.
 */
export function HearWelcome({ api, lineId, ready, onError, theme }) {
  const [loading, setLoading] = useState(false);
  const playing = useRef(null);   // { audio, url } while a clip's object URL is alive

  const release = useCallback(() => {
    if (!playing.current) return;
    playing.current.audio.pause?.();
    URL.revokeObjectURL(playing.current.url);
    playing.current = null;
  }, []);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; release(); };
  }, [release]);

  const hear = async () => {
    release();
    setLoading(true);
    try {
      const clip = await api.greeting(lineId);
      if (!mounted.current) return;   // the editor closed while the clip came: nothing is played, no URL is made
      const url = URL.createObjectURL(clip);
      const audio = new Audio(url);
      const mine = { audio, url };
      const done = () => { if (playing.current === mine) release(); };
      audio.onended = done;
      audio.onerror = done;
      playing.current = mine;
      await audio.play();
    } catch (e) {
      release();
      if (mounted.current) onError?.(e?.message || "The welcome couldn't be played.", 5000);
    } finally {
      if (mounted.current) setLoading(false);
    }
  };

  return (
    <span className="flex items-center gap-2">
      <button type="button" onClick={hear} disabled={!ready || loading}
        className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} disabled:opacity-40`}>
        Hear the welcome
      </button>
      {!ready && <span className={`text-[10px] ${theme.textSecondary}`}>Save to hear the new welcome.</span>}
    </span>
  );
}

/**
 * The line's calls, newest first, each with its transcript to open (an anonymous call's) and a way to delete it.
 * `api` has calls(lineId), call(id) and deleteCall(id): the admin's or the people's. `reloadKey` makes it read again.
 */
export function LineCalls({ theme, api, lineId, zone, showToast, reloadKey, onDeleted }) {
  const [calls, setCalls] = useState(null);
  const [failed, setFailed] = useState(null);
  const [open, setOpen] = useState(null);   // { id, messages, stats } of the transcript on show
  const [busyId, setBusyId] = useState(null);
  const [refreshing, setRefreshing] = useState(false);
  const [updatedAt, setUpdatedAt] = useState(null);

  const load = useCallback(async () => {
    try {
      setCalls(await api.calls(lineId));
      setFailed(null);
      setUpdatedAt(new Date());
    } catch (e) {
      setFailed(e.message);
    }
  }, [api, lineId]);
  useEffect(() => { load(); }, [load, reloadKey]);

  const wanted = useRef(null);   // the transcript on show: a late answer for one that was closed is dropped
  const openCall = async (id) => {
    const full = await api.call(id);
    if (wanted.current !== id) return;
    setOpen({ id, messages: full.messages ?? [], stats: Array.isArray(full.stats) ? full.stats : [] });
  };

  // The button reads the list again, and the transcript on show: the owner expects both to move.
  const refresh = async () => {
    setRefreshing(true);
    try {
      await load();
      if (open) await openCall(open.id).catch(() => {});
    } finally {
      setRefreshing(false);
    }
  };

  const toggle = async (c) => {
    if (open?.id === c.id || wanted.current === c.id) { wanted.current = null; setOpen(null); return; }
    wanted.current = c.id;
    setBusyId(c.id);
    try {
      await openCall(c.id);
    } catch (e) {
      if (wanted.current === c.id) wanted.current = null;   // so the next click retries, not closes
      showToast?.(e.message, 5000);
    } finally {
      setBusyId(null);
    }
  };

  const remove = async (c) => {
    if (!window.confirm(c.transcript ? 'Delete this call and its transcript?' : 'Delete this call?')) return;
    setBusyId(c.id);
    try {
      const { transcripts } = await api.deleteCall(c.id);
      setCalls((all) => all.filter((x) => x.id !== c.id));
      if (open?.id === c.id) { wanted.current = null; setOpen(null); }
      onDeleted?.(transcripts ?? 0);
      load();
    } catch (e) {
      showToast?.(e.message, 5000);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-3">
        <span className={`text-xs font-bold ${theme.text}`}>Calls</span>
        <RefreshControl onRefresh={refresh} busy={refreshing} updatedAt={updatedAt} zone={zone} theme={theme} />
      </div>
      <p className={`text-[10px] ${theme.textMuted}`}>Timings appear when the call ends.</p>
      {failed && <p role="alert" className="text-xs text-red-500">Could not load the calls: {failed}</p>}
      {calls?.length === 0 && <p className={`text-[10px] ${theme.textMuted}`}>No calls yet.</p>}
      {calls?.map((c) => (
        <div key={c.id} data-call={c.id} className={`flex flex-col gap-1 p-2 rounded border ${theme.border} text-xs`}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <CallFacts call={c} zone={zone} />
            {c.transcript && (
              <button type="button" onClick={() => toggle(c)} disabled={busyId === c.id} className="min-h-11 md:min-h-0 underline">
                Transcript
              </button>
            )}
            <button type="button" onClick={() => remove(c)} disabled={busyId === c.id} className="min-h-11 md:min-h-0 underline text-red-500">
              Delete call
            </button>
          </div>
          <CallNote theme={theme} call={c} />
          {open?.id === c.id && <CallTranscript theme={theme} messages={open.messages} stats={open.stats} />}
        </div>
      ))}
    </div>
  );
}
