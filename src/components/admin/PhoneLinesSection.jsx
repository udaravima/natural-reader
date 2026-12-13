import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { X } from 'lucide-react';
import { apiFetch } from '../../utils/apiFetch';
import { phoneApi } from '../../lib/phoneApi';
import { projectsApi } from '../../lib/projectsApi';
import { formatMoment } from '../../lib/zoneFormat';
import { CLOSED_WORDS, limitsProblem, minutesText, plural, profileLabel, secondsOf } from '../../lib/phoneCalls';
import { AttachmentLine, HearWelcome, LineCalls, LineRouting } from './PhoneCallParts';
import PeoplePicker from '../people/PeoplePicker';
import { SearchableSelect } from '../SearchableList';
import { firstLocal, modelLabel, useChatModels } from './useChatModels';

/**
 * Admin console: phone lines (phone lines spec §5.8). A list of lines with the listener's state, and an editor for
 * one: its extension and managers, the model, the voice and the welcome, then the dialplan snippet for the phone
 * system and the line's calls with their transcripts.
 *
 * A line has no project here: a project goes on a line from the project's own page (a manager who maintains it), and
 * the editor only says what is on the line now. It reuses what the console already has: the chat models (Models), the
 * people lookup (Projects), and the picker look of ChatVoicePicker. Voices come from the phone API's own list, which
 * holds only the voices a line can use.
 */

const LISTENER_OFF = 'The phone listener is off. Set PHONE_AUDIOSOCKET_LISTEN and PHONE_AUDIOSOCKET_ALLOW, then restart.';
const NO_PBX_ADDRESS = 'Set PHONE_PBX_ADDRESS to the address your phone system dials, then restart.';
const SNIPPET_HINT = "Pick any free extension. The id is this line's.";
const TOKENS_HINT = "Empty: the server's default. 0: no limit.";
const welcomeFor = (name) => `Hello, you've reached ${name.trim() || 'this line'}. I'm an automated assistant. How can I help?`;

/** The form's values, as the API's (extension digits, the limits, dailyTokens 0 and up). The first problem, or null. */
function problemOf(f) {
  const whole = (text) => text.trim() !== '' && Number.isInteger(Number(text));
  if (!/^[0-9]{0,15}$/.test(f.extension.trim())) return 'Extension must be digits only, up to 15.';
  if (!f.voice) return 'Pick a voice. The list of voices has not loaded: reload the page if it does not appear.';
  const limits = limitsProblem(f);
  if (limits) return limits;
  // 0 is no limit, not a cap of nothing (inference_budget treats 0 and None alike).
  if (f.dailyTokens.trim() !== '' && (!whole(f.dailyTokens) || Number(f.dailyTokens) < 0 || !Number.isSafeInteger(Number(f.dailyTokens)))) {
    return "Tokens a day must be a whole number (0 for no limit), or empty for the server's default.";
  }
  return null;
}

/** The voice a new line starts on: its engine's first voice (and first accent), or the first engine's when its own
 * isn't offered; nothing while the voices haven't arrived. */
function firstVoice(voices, engine) {
  const entry = voices.find((v) => v.engine === engine) ?? voices[0];
  if (!entry?.voices?.length) return {};
  return { engine: entry.engine, voice: entry.voices[0], accent: entry.accents?.[0]?.code ?? '' };
}

/** The editor's fields for a saved line. Minutes and tokens are text while they are typed. */
function formOf(line) {
  return {
    name: line.name, extension: line.extension ?? '', managers: line.managers, model: line.model,
    engine: line.voice.engine, voice: line.voice.voice, accent: line.voice.accent ?? '',
    greeting: line.greeting, greetingTouched: true, maxCallMin: minutesText(line.maxCallS),
    maxCalls: String(line.maxCalls), routing: line.routing ?? 'fixed', lineProfile: line.profile?.id ?? 'default', callerProjects: !!line.callerProjects,
    dailyTokens: line.dailyTokens == null ? '' : String(line.dailyTokens), enabled: line.enabled,
  };
}

/** Whether an accent belongs with an engine: Google's two have one, Kokoro doesn't. */
const voiceOf = (f) => ({ engine: f.engine, voice: f.voice, ...(f.accent && f.engine !== 'kokoro' ? { accent: f.accent } : {}) });
const sameVoice = (a, b) => a.engine === b.engine && a.voice === b.voice && (a.accent ?? '') === (b.accent ?? '');

/** The whole line as a create body. */
function createBody(f) {
  return {
    name: f.name.trim(), enabled: f.enabled, extension: f.extension.trim() || null, managers: f.managers.map((m) => m.id),
    model: f.model, voice: voiceOf(f), greeting: f.greeting.trim(), maxCallS: secondsOf(f.maxCallMin),
    maxCalls: Number(f.maxCalls), dailyTokens: f.dailyTokens === '' ? null : Number(f.dailyTokens),
  };
}

/** Only what differs from the saved line: a save never re-sends (or re-renders) what didn't change. */
function patchBody(f, line) {
  const next = createBody(f);
  const was = createBody(formOf(line));
  const out = {};
  if (!line.project && f.routing !== 'fixed' && f.lineProfile !== (line.profile?.id ?? 'default')) out.lineProfile = f.lineProfile;
  if (f.routing !== (line.routing ?? 'fixed')) out.routing = f.routing;
  if (line.access === 'verified' && f.callerProjects !== !!line.callerProjects) out.callerProjects = f.callerProjects;
  for (const key of ['name', 'enabled', 'extension', 'model', 'greeting', 'maxCallS', 'maxCalls', 'dailyTokens']) {
    if (next[key] !== was[key]) out[key] = next[key];
  }
  // the managers are one set, sent whole; the order they were added in is not a change
  if (next.managers.length !== was.managers.length || next.managers.some((id) => !was.managers.includes(id))) out.managers = next.managers;
  if (!sameVoice(next.voice, was.voice)) out.voice = next.voice;
  return out;
}

export function PhoneLinesSection({ theme, apiHost, apiPort, showToast, onDirtyChange, zone = 'UTC' }) {
  const api = useMemo(() => phoneApi(apiHost, apiPort), [apiHost, apiPort]);
  const models = useChatModels(apiHost, apiPort);
  const lookup = useMemo(() => projectsApi(apiHost, apiPort).lookup, [apiHost, apiPort]);   // the people picker's search
  const [lines, setLines] = useState(null);       // null while loading
  const [loadError, setLoadError] = useState(null);
  const [status, setStatus] = useState(null);     // the listener: { listening, pbx_address, active }
  const [voices, setVoices] = useState([]);       // [{ engine, label, voices, accents? }]
  const [engineNames, setEngineNames] = useState({});   // engine id -> display name, for one /voices leaves out
  const [editing, setEditing] = useState(null);   // null: the list; { line } a saved line; { line: null } a new one
  const [draft, setDraft] = useState(null);
  // A new line starts on the first local model and its engine's first voice, but the models and the voices may
  // arrive after "New line" was pressed: until one is picked, each follows its list.
  const withModel = draft && !draft.model ? { ...draft, model: firstLocal(models) } : draft;
  const form = withModel && !withModel.voice ? { ...withModel, ...firstVoice(voices, withModel.engine) } : withModel;
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState(false);   // an Edit is reading its line
  const [problem, setProblem] = useState(null);     // the last refusal: { message, reason }, in the API's words
  const error = problem?.message ?? null;
  const setError = (e) => setProblem(e ? { message: e.message ?? e, reason: e.reason } : null);
  const [callsKey, setCallsKey] = useState(0);     // bumped to make the calls list read again

  const load = useCallback(async () => {
    try {
      setLines(await api.lines());
      setLoadError(null);
    } catch (e) {
      setLoadError(e.message);
    }
    try { setStatus(await api.status()); } catch { setStatus(null); }
  }, [api]);

  useEffect(() => { load(); }, [load]);

  // The pickers' choices: read once, both at the same time, each on its own. A failed or hung read leaves its
  // own picker short, never the section blank.
  useEffect(() => {
    let cancelled = false;
    const reads = [
      async () => {
        const v = await api.voices();
        if (!cancelled && Array.isArray(v?.engines)) setVoices(v.engines);
      },
      async () => {
        // The chat voice's engine list names every engine, set up or not: it names a saved engine /voices left out.
        const res = await apiFetch(apiHost, apiPort, '/v1/admin/chat-voice');
        const body = res.ok ? await res.json() : null;
        if (!cancelled && Array.isArray(body?.engines)) setEngineNames(Object.fromEntries(body.engines.map((e) => [e.id, e.label])));
      },
    ];
    // A failure is that picker's alone: the voices stay empty, or the raw engine id shows.
    Promise.allSettled(reads.map((read) => read()));
    return () => { cancelled = true; };
  }, [api, apiHost, apiPort]);

  const saved = editing?.line ?? null;
  const dirty = form !== null && (saved ? Object.keys(patchBody(form, saved)).length > 0 : form.name.trim() !== '');
  useEffect(() => { onDirtyChange?.(dirty); }, [dirty, onDirtyChange]);

  /** Replace a line in the list (and the open editor) with a fresher copy of it. */
  const adopt = (line) => {
    setLines((all) => (all ?? []).map((l) => (l.id === line.id ? line : l)));
    setEditing({ line });
  };

  const opening_ = useRef(null);   // what is being opened: a line id, or 'new'; a slower answer for another is dropped

  const open = async (listed) => {
    setError(null);
    let line = listed;
    if (line) {
      // The list was read when the section opened: read this line again, so what the editor shows is current.
      opening_.current = listed.id;
      setOpening(true);
      try {
        line = await api.getLine(listed.id);
      } catch (e) {
        if (opening_.current !== listed.id) { setOpening(false); return; }
        opening_.current = null;
        setOpening(false);
        if (e.status === 404) { setError(e); load(); return; }
        setError(e);   // the network: the list's copy would be stale, so open nothing
        return;
      }
      // Another editor was opened meanwhile. Today Edit and New line are disabled while a line is read, so this
      // can't happen from the screen; "Opening…" is still never left behind if it does.
      if (opening_.current !== listed.id) { setOpening(false); return; }
      opening_.current = null;
      setOpening(false);
      adopt(line);
      setDraft(formOf(line));
    } else {
      opening_.current = 'new';
      setOpening(false);   // a new editor supersedes any read still running: its answer will be dropped
      const engine = voices[0];
      setDraft({
        name: '', extension: '', managers: [], model: firstLocal(models), engine: engine?.engine ?? 'kokoro',
        voice: engine?.voices[0] ?? '', accent: engine?.accents?.[0]?.code ?? '', greeting: welcomeFor(''),
        greetingTouched: false, maxCallMin: '10', maxCalls: '2', dailyTokens: '', enabled: false,
      });
    }
    setEditing({ line });
  };

  /** A call's transcript went: the line has one fewer. A functional update, so a save landing meanwhile isn't undone. */
  const fewerTranscripts = (n) => {
    const fewer = (l) => ({ ...l, transcripts: Math.max(0, l.transcripts - n) });
    setLines((all) => (all ?? []).map((l) => (l.id === saved.id ? fewer(l) : l)));
    setEditing((cur) => (cur?.line?.id === saved.id ? { line: fewer(cur.line) } : cur));
  };

  /** "Load it again": the line as the server has it now, with the form made from it (R12.8.2). */
  const reload = async () => {
    setBusy(true);
    try {
      const line = await api.getLine(saved.id);
      adopt(line);
      setDraft(formOf(line));
      setCallsKey((k) => k + 1);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    if (dirty && !window.confirm('Discard the unsaved changes to this line?')) return;
    load();   // the list may have changed under the editor (calls today, access)
    setEditing(null);
    setDraft(null);
    setError(null);
  };

  const set = (patch) => setDraft((f) => ({ ...f, ...patch }));
  const setName = (name) => setDraft((f) => ({ ...f, name, ...(f.greetingTouched ? {} : { greeting: welcomeFor(name) }) }));
  const setEngine = (engine) => {
    const entry = voices.find((v) => v.engine === engine);
    if (!entry && saved && engine === saved.voice.engine) {
      // The saved engine isn't offered now, so there is no list to take a voice from: back to the saved one.
      set({ engine, voice: saved.voice.voice, accent: saved.voice.accent ?? '' });
      return;
    }
    set({ engine, voice: entry?.voices[0] ?? '', accent: entry?.accents ? (form.accent || entry.accents[0].code) : '' });
  };

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const line = saved ? await api.updateLine(saved.id, patchBody(form, saved)) : await api.createLine(createBody(form));
      setLines((all) => (saved ? all.map((l) => (l.id === line.id ? line : l)) : [...(all ?? []), line]));
      setEditing({ line });
      setDraft(formOf(line));
      setCallsKey((k) => k + 1);
      showToast?.(`${line.name} saved.`, 4000);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      // The count in the question is read now, not when the section opened.
      let current = saved;
      try { current = await api.getLine(saved.id); adopt(current); } catch { /* ask with what is shown */ }
      if (!window.confirm(`Delete ${current.name} and its ${plural(current.transcripts, 'call transcript')}?`)) return;
      await api.deleteLine(saved.id);
      showToast?.(`${saved.name} deleted.`, 4000);
      setLines((all) => all.filter((l) => l.id !== saved.id));
      setEditing(null);
      setDraft(null);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const restoreAccess = async () => {
    setBusy(true);
    setError(null);
    try {
      const line = await api.restoreAccess(saved.id);
      setLines((all) => all.map((l) => (l.id === line.id ? line : l)));
      setEditing({ line });
      showToast?.(`${line.name} can read ${line.project?.name ?? 'its project'} again.`, 4000);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const heading = (
    <div className="flex items-center justify-between">
      <h2 className="text-xs font-bold uppercase tracking-wider text-blue-500">Phone lines</h2>
      {!editing && (
        <button type="button" onClick={() => open(null)} disabled={lines === null || opening}
          className="min-h-11 md:min-h-0 px-3 py-1 text-xs rounded border border-blue-500 text-blue-500 disabled:opacity-40">
          New line
        </button>
      )}
    </div>
  );

  return (
    <section className="flex flex-col gap-3" aria-label="Phone lines">
      {heading}
      {editing ? (
        <LineEditor
          theme={theme} api={api} saved={saved} form={form} set={set} setName={setName} setEngine={setEngine}
          voices={voices} models={models} status={status} lookup={lookup}
          busy={busy} dirty={dirty} error={error} zone={zone} showToast={showToast}
          changed={problem?.reason === 'line_changed'} callsKey={callsKey}
          onSave={save} onCancel={close} onDelete={remove} onRestore={restoreAccess} onReload={reload}
          onCallDeleted={fewerTranscripts} engineNames={engineNames}
        />
      ) : (
        <LineList theme={theme} lines={lines} status={status} loadError={loadError} zone={zone} onRetry={load} onEdit={open}
          opening={opening} error={error} />
      )}
    </section>
  );
}

/** What a line's card says about it, and its colour: what a caller would get now. */
function lineState(l, status, theme) {
  if (!l.enabled || l.closedReason === 'off') return { text: 'Off', tone: theme.textMuted };
  if (l.closedReason) return { text: CLOSED_WORDS[l.closedReason] ?? 'Closed', tone: 'text-amber-500' };
  // It would answer, but no call can arrive until the listener is set up and the server restarted.
  if (status?.listening === false) return { text: 'On · the listener is off', tone: 'text-amber-500' };
  return { text: 'On', tone: 'text-green-600' };
}

function LineList({ theme, lines, status, loadError, zone, onRetry, onEdit, opening, error }) {
  return (
    <>
      {status && (
        <p className={`text-xs ${theme.textSecondary}`}>
          {!status.listening ? LISTENER_OFF
            : !status.pbx_address ? NO_PBX_ADDRESS
              : `Listening for your phone system at ${status.pbx_address} · ${plural(status.active, 'call')} now`}
        </p>
      )}
      {opening && <p role="status" className={`text-xs ${theme.textMuted}`}>Opening…</p>}
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      {loadError && (
        <p role="alert" className="text-xs text-red-500 flex items-center gap-2">
          Could not load the phone lines: {loadError}
          <button type="button" onClick={onRetry} className="min-h-11 md:min-h-0 underline">Retry</button>
        </p>
      )}
      {lines === null ? (
        loadError ? null : <p className={`text-xs ${theme.textMuted}`}>Loading…</p>
      ) : lines.length === 0 ? (
        !loadError && <p className={`text-xs ${theme.textMuted}`}>No phone lines yet. New line makes the first one.</p>
      ) : lines.map((l) => {
        const state = lineState(l, status, theme);
        return (
          <div key={l.id} data-line={l.id} className={`flex items-center justify-between gap-2 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary} text-xs`}>
            <span className="flex flex-col gap-0.5 min-w-0">
              <span className="flex flex-wrap items-center gap-x-2">
                <span className="font-bold truncate">{l.name}</span>
                <span className={state.tone}>{state.text}</span>
              </span>
              <span className={`text-[10px] ${theme.textMuted}`}>
                {`${l.profile?.name ? profileLabel(l.profile) : 'Default profile'} · ${l.project?.name ?? (l.routing === 'general' ? 'General chat' : l.routing === 'assigned' ? (l.assignedProjects?.length ?? 0) + ' assigned projects' : 'No project yet')}`}
              </span>
              <span className={`text-[10px] ${theme.textMuted}`}>
                {plural(l.callsToday, 'call')} today{l.lastCallAt ? ` · last ${formatMoment(l.lastCallAt, zone)}` : ''}
              </span>
            </span>
            <button type="button" onClick={() => onEdit(l)} disabled={opening} aria-label={`Edit ${l.name}`} className="min-h-11 md:min-h-0 underline shrink-0">
              Edit
            </button>
          </div>
        );
      })}
    </>
  );
}

function Field({ theme, label, children }) {
  return (
    <div className="flex flex-col gap-1">
      <span className={`text-xs font-bold ${theme.text}`}>{label}</span>
      {children}
    </div>
  );
}

function LineEditor({ theme, api, saved, form, set, setName, setEngine, voices, models, status, lookup,
  busy, dirty, error, changed, callsKey, zone, showToast, onSave, onCancel, onDelete, onRestore, onReload, onCallDeleted, engineNames }) {
  const input = `min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} ${theme.text}`;
  const engine = voices.find((v) => v.engine === form.engine);

  // The choices. The line's own saved value is always one of them, built from `saved` (not from the form, so
  // picking another value and then the saved one back still works), even when the server no longer offers it.
  const withSaved = (options, value, label) => (value !== undefined && value !== null && value !== ''
    && !options.some((o) => o.value === value) ? [...options, { value, label }] : options);
  const modelOptions = withSaved(models.map((m) => ({ value: m.id, label: modelLabel(m) })), saved?.model, `${saved?.model} (not offered now)`);
  const engineOptions = withSaved(voices.map((v) => ({ value: v.engine, label: v.label })), saved?.voice.engine,
    `${engineNames[saved?.voice.engine] ?? saved?.voice.engine} (not set up here)`);
  const onSavedEngine = saved && form.engine === saved.voice.engine;
  const voiceOptions = withSaved((engine?.voices ?? []).map((v) => ({ value: v, label: v })),
    onSavedEngine ? saved.voice.voice : undefined, `${saved?.voice.voice} (not offered now)`);
  const accentOptions = withSaved((engine?.accents ?? []).map((a) => ({ value: a.code, label: a.label })),
    onSavedEngine ? saved.voice.accent : undefined, `${saved?.voice.accent} (not offered now)`);
  const invalid = problemOf(form);

  const welcomeSaved = saved !== null && form.greeting.trim() === saved.greeting
    && sameVoice(voiceOf(form), { ...saved.voice, accent: saved.voice.accent ?? undefined });
  const canSave = !busy && form.name.trim() !== '' && form.greeting.trim() !== '' && form.model !== '' && (saved ? dirty : true) && invalid === null;

  return (
    <div className="flex flex-col gap-3">
      <h3 className={`text-xs font-bold ${theme.text}`}>{saved ? 'Edit line' : 'New line'}</h3>
      {error && (
        <p role="alert" className="flex flex-wrap items-center gap-2 text-xs text-red-500">
          {error}
          {changed && <button type="button" onClick={onReload} disabled={busy} className="min-h-11 md:min-h-0 underline">Load it again</button>}
        </p>
      )}

      <Field theme={theme} label="Name">
        <input aria-label="Name" value={form.name} maxLength={60} onChange={(e) => setName(e.target.value)} className={input} />
      </Field>
      <Field theme={theme} label="Extension">
        <input aria-label="Extension" value={form.extension} inputMode="numeric" maxLength={15} placeholder="none yet"
          onChange={(e) => set({ extension: e.target.value })} className={`${input} w-40`} />
        <span className={`text-[10px] ${theme.textSecondary}`}>The number your phone system dials to reach this line. Digits only.</span>
      </Field>
      <Field theme={theme} label="Managers">
        <ManagerPicker theme={theme} lookup={lookup} managers={form.managers} onChange={(managers) => set({ managers })} />
      </Field>
      <Field theme={theme} label="Project">
        {(!saved || saved.project || saved.assignedProjects?.length > 0) && <AttachmentLine theme={theme} line={saved ?? { project: null }} />}
        <LineRouting api={api} line={saved} form={form} set={set} theme={theme} busy={busy} />
        {saved?.access === 'verified' && saved.project && (
          <div className="mt-2 space-y-1">
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" checked={form.callerProjects} disabled={busy || !!saved.assignedProjects?.length}
                onChange={(e) => set({ callerProjects: e.target.checked })} />
              Let verified callers choose a project by voice
            </label>
            <p className={`text-[11px] ${theme.textSecondary}`}>
              Add more projects from their Phone tabs. Callers can only choose assigned projects they belong to.
              Remove extra assignments before disabling this option.
            </p>
          </div>
        )}
        {saved?.projectAccess === false && (
          <p className="flex flex-wrap items-center gap-2 text-[10px] text-amber-500">
            No access to {saved.project?.name}
            <button type="button" onClick={onRestore} disabled={busy} className="min-h-11 md:min-h-0 underline">
              Give it access again
            </button>
          </p>
        )}
      </Field>
      <Field theme={theme} label="Model">
        <SearchableSelect theme={theme} aria-label="Model" findLabel="Find a model" value={form.model}
          onChange={(model) => set({ model })} options={modelOptions} className={input} />
      </Field>
      <Field theme={theme} label="Voice">
        <div className="flex flex-wrap items-center gap-2">
          <SearchableSelect theme={theme} aria-label="Voice engine" findLabel="Find an engine" value={form.engine}
            onChange={setEngine} options={engineOptions} className={input} wrapperClassName="!w-auto" />
          <SearchableSelect theme={theme} aria-label="Voice" findLabel="Find a voice" value={form.voice}
            onChange={(voice) => set({ voice })} options={voiceOptions} className={input} wrapperClassName="!w-auto" />
          {accentOptions.length > 0 && (
            <SearchableSelect theme={theme} aria-label="English accent" findLabel="Find an accent" value={form.accent}
              onChange={(accent) => set({ accent })} options={accentOptions}
              className={input} wrapperClassName="!w-auto" />
          )}
          <HearWelcome api={api} lineId={saved?.id} ready={welcomeSaved} onError={showToast} theme={theme} />
        </div>
      </Field>
      <Field theme={theme} label="Welcome message">
        <p className="text-xs">For verified calls, introduce the line here. The assistant asks for the phone ID and PIN,
          then greets the caller by first name when available. {(form.callerProjects || form.routing === 'assigned')
            ? 'It confirms the project before asking “How can I help?”'
            : 'It then asks “How can I help?”'}</p>
        {form.greeting.trim().endsWith(' How can I help?') && (
          <button type="button" className="min-h-11 md:min-h-0 text-xs underline"
            onClick={() => set({ greeting: form.greeting.trim().slice(0, -' How can I help?'.length), greetingTouched: true })}>
            Use introduction only
          </button>
        )}
        <textarea aria-label="Welcome message" rows={3} maxLength={400} value={form.greeting}
          onChange={(e) => set({ greeting: e.target.value, greetingTouched: true })} className={input} />
      </Field>
      <div className="flex flex-wrap gap-4">
        <Field theme={theme} label="Longest call (minutes)">
          <input type="number" aria-label="Longest call (minutes)" min={1} max={60} step="any" value={form.maxCallMin}
            onChange={(e) => set({ maxCallMin: e.target.value })} className={`${input} w-24`} />
        </Field>
        <Field theme={theme} label="Calls at once">
          <input type="number" aria-label="Calls at once" min={1} max={20} step={1} value={form.maxCalls}
            onChange={(e) => set({ maxCalls: e.target.value })} className={`${input} w-24`} />
        </Field>
        <Field theme={theme} label="Tokens a day">
          <input type="number" aria-label="Tokens a day" min={0} step={1000} value={form.dailyTokens} placeholder="default"
            onChange={(e) => set({ dailyTokens: e.target.value })} className={`${input} w-32`} />
          <span className={`text-[10px] ${theme.textSecondary}`}>{TOKENS_HINT}</span>
        </Field>
      </div>
      <label className="flex items-center gap-2 text-xs min-h-11 md:min-h-0">
        <input type="checkbox" aria-label="Line is on" checked={form.enabled} disabled={!saved?.project && !saved?.assignedProjects?.length && form.routing !== 'general' && !form.enabled}
          onChange={(e) => set({ enabled: e.target.checked })} />
        Line is on
        {!saved?.project && !saved?.assignedProjects?.length && form.routing !== 'general' && !form.enabled && <span className={`text-[10px] ${theme.textSecondary}`}>A project must be on the line to switch it on.</span>}
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={onSave} disabled={!canSave}
          className="min-h-11 md:min-h-0 px-3 py-1 text-xs rounded border border-blue-500 text-blue-500 disabled:opacity-40">
          {busy ? <Loader2 size={12} className="animate-spin" aria-label="Saving" /> : 'Save line'}
        </button>
        {invalid && <span className="text-[10px] text-amber-500">{invalid}</span>}
        <button type="button" onClick={onCancel} disabled={busy} className="min-h-11 md:min-h-0 underline text-xs">
          {saved ? 'Back to the lines' : 'Cancel'}
        </button>
        {saved && (
          <button type="button" onClick={onDelete} disabled={busy} className="min-h-11 md:min-h-0 underline text-xs text-red-500">
            Delete line
          </button>
        )}
      </div>

      {saved && <Snippet theme={theme} line={saved} status={status} showToast={showToast} />}
      {saved && <LineCalls theme={theme} api={api} lineId={saved.id} zone={zone} showToast={showToast} reloadKey={callsKey} onDeleted={onCallDeleted} />}
    </div>
  );
}

/** The line's managers as chips with a remove button each, and a search over everyone to add one (an admin's lookup
 * covers every account). */
function ManagerPicker({ theme, lookup, managers, onChange }) {
  return (
    <div className="flex flex-col gap-1">
      {managers.length > 0 && (
        <ul aria-label="Managers" className="flex flex-wrap gap-2">
          {managers.map((m) => (
            <li key={m.id} className={`flex items-center gap-1 px-2 py-0.5 text-xs rounded border ${theme.border}`}>
              <span>{m.name}</span>
              <button type="button" aria-label={`Remove ${m.name}`} onClick={() => onChange(managers.filter((x) => x.id !== m.id))}
                className="min-h-11 md:min-h-0 hover:text-red-500">
                <X size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <PeoplePicker theme={theme} lookup={lookup} searchEveryone label="Find a manager" excludeIds={managers.map((m) => m.id)}
        excludedLabel="Already a manager." onPick={(p) => onChange([...managers, { id: p.id, name: p.name }])} />
      <span className={`text-[10px] ${theme.textSecondary}`}>
        Managers edit the welcome, voice and limits, and read the calls. They stay with you: the model, extension and daily tokens.
      </span>
    </div>
  );
}

/** The dialplan lines for the phone system, or what has to be set first. */
function Snippet({ theme, line, status, showToast }) {
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(line.snippet);
      showToast?.('Copied the dialplan lines.', 3000);
    } catch {
      showToast?.("Couldn't copy: select the lines and copy them by hand.", 5000);
    }
  };
  // The line's snippet is null while the listener is off, or when it is on with no address a phone system can dial.
  const missing = status?.listening === false ? LISTENER_OFF : NO_PBX_ADDRESS;
  return (
    <div className="flex flex-col gap-1">
      <span className={`text-xs font-bold ${theme.text}`}>Connect your phone system (Asterisk)</span>
      {line.snippet ? (
        <>
          <pre data-testid="phone-snippet" className={`p-2 text-[11px] rounded border ${theme.border} ${theme.bgSecondary} overflow-x-auto`}>
            {line.snippet}
          </pre>
          <div className="flex items-center gap-3">
            <span className={`text-[10px] ${theme.textSecondary}`}>{SNIPPET_HINT}</span>
            <button type="button" onClick={copy} className="min-h-11 md:min-h-0 underline text-xs">Copy</button>
          </div>
        </>
      ) : (
        <p className={`text-[10px] ${theme.textSecondary}`}>{status ? missing : 'The listener could not be read.'}</p>
      )}
    </div>
  );
}
