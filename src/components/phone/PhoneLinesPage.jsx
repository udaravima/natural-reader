import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Loader2, Phone } from 'lucide-react';
import { phoneLinesApi } from '../../lib/phoneLinesApi';
import { CLOSED_WORDS, limitsProblem, minutesText, secondsOf } from '../../lib/phoneCalls';
import { AttachmentLine, HearWelcome, LineCalls, LineRouting } from '../admin/PhoneCallParts';
import { SearchableSelect } from '../SearchableList';

/**
 * Phone lines, for the people who manage a line (members-only lines spec 5.1). Reached from the profile menu, which
 * shows it only to someone with `manages_lines`. Every line the server lists with `can.manage` gets a card: its
 * welcome, its voice (the engine is the admin's choice, so it is named, not picked), the longest call and calls at
 * once, whether the line is on, "Hear the welcome", and its calls.
 *
 * What a manager can't do here: the model, extension, name, daily tokens and managers stay with the admin, and a
 * project goes on a line from the project's own page, so the card only says what is on the line now.
 */

// The browser's own zone: the deployment's is the admin's setting, which a manager can't read.
const browserZone = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
};

const formOf = (line) => ({
  greeting: line.greeting, voice: line.voice.voice, accent: line.voice.accent ?? '',
  maxCallMin: minutesText(line.maxCallS), maxCalls: String(line.maxCalls), routing: line.routing ?? 'fixed', lineProfile: line.profile?.id ?? 'default', enabled: line.enabled,
});

/** Only what differs from the saved line, in the manager's body: never the engine, model or name. `google`: the
 * line's engine has an English accent, which travels with the voice. */
function patchBody(f, line, google) {
  const out = {};
  if (!line.project && f.routing !== 'fixed' && f.lineProfile !== (line.profile?.id ?? 'default')) out.lineProfile = f.lineProfile;
  if (f.routing !== (line.routing ?? 'fixed')) out.routing = f.routing;
  if (f.greeting.trim() !== line.greeting) out.greeting = f.greeting.trim();
  if (f.voice !== line.voice.voice || (google && f.accent !== (line.voice.accent ?? ''))) {
    out.voice = { voice: f.voice, ...(google && f.accent ? { accent: f.accent } : {}) };
  }
  if (secondsOf(f.maxCallMin) !== line.maxCallS) out.maxCallS = secondsOf(f.maxCallMin);
  if (Number(f.maxCalls) !== line.maxCalls) out.maxCalls = Number(f.maxCalls);
  if (f.enabled !== line.enabled) out.enabled = f.enabled;
  return out;
}

function stateOf(line, theme) {
  if (!line.enabled || line.closedReason === 'off') return { text: 'Off', tone: theme.textMuted };
  if (line.closedReason) return { text: CLOSED_WORDS[line.closedReason] ?? 'Closed', tone: 'text-amber-500' };
  return { text: 'On', tone: 'text-green-600' };
}

function Field({ theme, label, children }) {
  return (
    <div className="flex flex-col gap-1">
      <span className={`text-xs font-bold ${theme.text}`}>{label}</span>
      {children}
    </div>
  );
}

function LineCard({ theme, api, line: initial, zone, showToast, onDirtyChange }) {
  const [line, setLine] = useState(initial);
  const [form, setForm] = useState(() => formOf(initial));
  const [info, setInfo] = useState(null);   // the voices of the line's own engine: { engine, label, voices, accents? }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [callsKey, setCallsKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // A failed read leaves the saved voice as the only choice; the rest of the card still works.
    api.voices(initial.id).then((v) => { if (!cancelled) setInfo(v); }).catch(() => {});
    return () => { cancelled = true; };
  }, [api, initial.id]);

  const google = Boolean(info?.accents);
  const patch = patchBody(form, line, google);
  const dirty = Object.keys(patch).length > 0;
  useEffect(() => { onDirtyChange(line.id, dirty); }, [line.id, dirty, onDirtyChange]);
  useEffect(() => () => onDirtyChange(initial.id, false), [initial.id, onDirtyChange]);

  const set = (change) => setForm((f) => ({ ...f, ...change }));
  const invalid = limitsProblem(form);
  const canSave = !busy && dirty && invalid === null && form.greeting.trim() !== '';
  const input = `min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} ${theme.text}`;

  // The saved voice is always a choice, even when the engine no longer lists it.
  const withSaved = (options, value) => (value && !options.some((o) => o.value === value)
    ? [...options, { value, label: `${value} (not offered now)` }] : options);
  const voiceOptions = withSaved((info?.voices ?? []).map((v) => ({ value: v, label: v })), line.voice.voice);
  const accentOptions = withSaved((info?.accents ?? []).map((a) => ({ value: a.code, label: a.label })), line.voice.accent);
  const welcomeSaved = form.greeting.trim() === line.greeting && form.voice === line.voice.voice
    && (!google || form.accent === (line.voice.accent ?? ''));

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const saved = await api.updateLine(line.id, patch);
      // the people's PATCH answers with the line, not with what this person may do to it: that hasn't changed
      const next = { ...saved, can: line.can };
      setLine(next);
      setForm(formOf(next));
      setCallsKey((k) => k + 1);
      showToast?.(`${next.name} saved.`, 4000);
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };

  const state = stateOf(line, theme);

  return (
    <section aria-label={line.name} data-line={line.id} className={`flex flex-col gap-3 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h2 className="text-sm font-bold">{line.name}</h2>
        <span className={`text-xs ${state.tone}`}>{state.text}</span>
      </div>
      {(line.project || line.assignedProjects?.length > 0) && <AttachmentLine theme={theme} line={line} />}
      <LineRouting api={api} line={line} form={form} set={set} theme={theme} busy={busy} />
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}

      <Field theme={theme} label="Welcome message">
        <textarea aria-label="Welcome message" rows={3} maxLength={400} value={form.greeting}
          onChange={(e) => set({ greeting: e.target.value })} className={input} />
      </Field>
      <Field theme={theme} label="Voice">
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs ${theme.textSecondary}`}>{info?.label ?? line.voice.engine}</span>
          <SearchableSelect theme={theme} aria-label="Voice" findLabel="Find a voice" value={form.voice}
            onChange={(voice) => set({ voice })} options={voiceOptions} className={input} wrapperClassName="!w-auto" />
          {accentOptions.length > 0 && (
            <SearchableSelect theme={theme} aria-label="English accent" findLabel="Find an accent" value={form.accent}
              onChange={(accent) => set({ accent })} options={accentOptions} className={input} wrapperClassName="!w-auto" />
          )}
          <HearWelcome api={api} lineId={line.id} ready={welcomeSaved} onError={showToast} theme={theme} />
        </div>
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
      </div>
      <label className="flex items-center gap-2 text-xs min-h-11 md:min-h-0">
        <input type="checkbox" aria-label="Line is on" checked={form.enabled} disabled={!line.project && !line.assignedProjects?.length && form.routing !== 'general' && !form.enabled}
          onChange={(e) => set({ enabled: e.target.checked })} />
        Line is on
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" onClick={save} disabled={!canSave}
          className="min-h-11 md:min-h-0 px-3 py-1 text-xs rounded border border-blue-500 text-blue-500 disabled:opacity-40">
          {busy ? <Loader2 size={12} className="animate-spin" aria-label="Saving" /> : 'Save line'}
        </button>
        {invalid && <span className="text-[10px] text-amber-500">{invalid}</span>}
      </div>

      <LineCalls theme={theme} api={api} lineId={line.id} zone={zone} showToast={showToast} reloadKey={callsKey} />
    </section>
  );
}

export default function PhoneLinesPage({ theme, apiHost, apiPort, showToast, onBack, zone = browserZone() }) {
  const api = useMemo(() => phoneLinesApi(apiHost, apiPort), [apiHost, apiPort]);
  const [lines, setLines] = useState(null);   // null while loading
  const [loadError, setLoadError] = useState(null);
  const unsaved = useRef(new Set());          // the ids of the cards with changes not saved

  const load = useCallback(async () => {
    try {
      // the server also lists the lines my projects are on; only the ones I manage are mine to edit here
      setLines((await api.lines()).filter((l) => l.can?.manage));
      setLoadError(null);
    } catch (e) {
      setLoadError(e.message);
    }
  }, [api]);
  useEffect(() => { load(); }, [load]);

  const dirtyChange = useCallback((id, dirty) => { unsaved.current[dirty ? 'add' : 'delete'](id); }, []);
  const back = () => {
    if (unsaved.current.size > 0 && !window.confirm('Discard the unsaved changes to your phone lines?')) return;
    onBack();
  };

  return (
    <div className={`h-full w-full overflow-y-auto ${theme.bg} ${theme.text}`}>
      <div className="max-w-4xl mx-auto px-4 md:px-8 py-6 flex flex-col gap-4">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-lg font-bold flex items-center gap-2">
            <Phone size={18} className="text-blue-500" />
            Phone lines
          </h1>
          <button type="button" onClick={back}
            className={`flex items-center gap-1.5 min-h-11 md:min-h-0 px-2.5 py-1.5 text-xs rounded-lg border ${theme.border} ${theme.bgTertiary} hover:text-blue-500`}>
            <ArrowLeft size={14} /> Back
          </button>
        </div>
        {loadError && (
          <p role="alert" className="text-xs text-red-500 flex items-center gap-2">
            Could not load your phone lines: {loadError}
            <button type="button" onClick={load} className="min-h-11 md:min-h-0 underline">Retry</button>
          </p>
        )}
        {lines === null && !loadError && <p className={`text-xs ${theme.textMuted}`}>Loading…</p>}
        {lines?.length === 0 && <p className={`text-xs ${theme.textMuted}`}>You manage no phone line.</p>}
        {lines?.map((l) => (
          <LineCard key={l.id} theme={theme} api={api} line={l} zone={zone} showToast={showToast} onDirtyChange={dirtyChange} />
        ))}
      </div>
    </div>
  );
}
