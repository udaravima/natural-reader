import { useCallback, useEffect, useMemo, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiFetch } from '../../utils/apiFetch';
import { phoneLinesApi } from '../../lib/phoneLinesApi';
import { WARNING, profileLabel } from '../../lib/phoneCalls';

const lineLabel = (l) => (l.extension ? `${l.name} · ext ${l.extension}` : l.name);

/** Who may call, and which profile answers: the two choices the form for a free line and the form for a line the
 * project is on share. `value` is `{ access, profileId }` ('' for the default profile). A profile the library has
 * switched off stays selectable while it is the line's own, so saving an unchanged choice sends the same values. */
function Choices({ theme, name, value, onChange, profiles, current, disabled }) {
  const options = current && !profiles.some((p) => p.id === current.id) ? [...profiles, current] : profiles;
  return (
    <>
      <fieldset className="flex flex-col gap-1 text-xs" disabled={disabled}>
        <legend className={theme.textSecondary}>Who may call</legend>
        <label className="flex items-center gap-1.5">
          <input type="radio" name={`access-${name}`} checked={value.access === 'anyone'} onChange={() => onChange({ ...value, access: 'anyone' })} />
          Anyone
        </label>
        <label className="flex items-center gap-1.5">
          <input type="radio" name={`access-${name}`} checked={value.access === 'verified'} onChange={() => onChange({ ...value, access: 'verified' })} />
          Verified users only
        </label>
        {value.access === 'anyone' && <p className="text-[10px] text-amber-500">{WARNING}</p>}
      </fieldset>
      <label className="flex flex-col gap-1 text-xs">
        <span className={theme.textSecondary}>Answers as</span>
        <select value={value.profileId} onChange={(e) => onChange({ ...value, profileId: e.target.value })} disabled={disabled}
          className={`px-1.5 py-1 text-xs rounded border ${theme.border} ${theme.bg} ${theme.text}`}>
          <option value="">Default profile</option>
          {options.map((p) => <option key={p.id} value={p.id}>{p.enabled === false ? profileLabel(p) : p.name}</option>)}
        </select>
      </label>
    </>
  );
}

/** One line this project is on: change who may call and the profile, give the line its access back, take it off. */
function AttachedLine({ theme, line, project, profiles, busy, run, api }) {
  const [value, setValue] = useState({ access: line.access, profileId: line.profile?.id ?? '' });
  const [asking, setAsking] = useState(false);
  const body = (v) => ({ projectId: project.id, profileId: v.profileId || null, access: v.access });
  const { can } = line;
  return (
    <li className={`flex flex-col gap-2 p-2 rounded border ${theme.border} ${theme.bgSecondary}`}>
      <span className="text-xs font-bold">{`On ${line.extension ? `${line.name} (ext ${line.extension})` : line.name}`}</span>
      {line.projectAccess === false && (
        <p className="flex flex-wrap items-center gap-2 text-[11px] text-amber-500">
          {`${line.name} can't read this project any more.`}
          {can.changeAttachment && (
            // The stored values, never the form's: an unsaved "Anyone" must not go out with an access restore.
            <button onClick={() => run(() => api.attach(line.id, body({ access: line.access, profileId: line.profile?.id ?? '' })), 'Gave the line its access again.')} disabled={busy}
              className="underline">Give access again</button>
          )}
        </p>
      )}
      {can.changeAttachment && (
        <>
          <Choices theme={theme} name={line.id} value={value} onChange={setValue} profiles={profiles} current={line.profile} disabled={busy} />
          <span>
            <button onClick={() => run(() => api.attach(line.id, body(value)), `Saved ${line.name}.`)} disabled={busy}
              className="px-2 py-1 text-xs rounded bg-blue-500 text-white disabled:opacity-50">Save</button>
          </span>
        </>
      )}
      {can.detach && !asking && (
        <button onClick={() => setAsking(true)} className="self-start text-xs underline text-red-500">Take off the line</button>
      )}
      {asking && (
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <span className={theme.textSecondary}>
            {`Take ${project.name} off ${line.name}? The line switches off until a project is put on it again.`}
          </span>
          <button onClick={async () => { await run(() => api.detach(line.id), `Took ${project.name} off ${line.name}.`); setAsking(false); }}
            disabled={busy} className="underline text-red-500">Take off</button>
          <button onClick={() => setAsking(false)} className="underline">Cancel</button>
        </div>
      )}
    </li>
  );
}

/** The form for a free line this person manages. */
function PutOnLine({ theme, free, project, profiles, busy, run, api }) {
  const [lineId, setLineId] = useState(free[0].id);
  const [value, setValue] = useState({ access: 'verified', profileId: '' });
  return (
    <div className={`flex flex-col gap-2 p-2 rounded border ${theme.border}`}>
      <span className="text-xs font-bold">Put this project on a line</span>
      <label className="flex flex-col gap-1 text-xs">
        <span className={theme.textSecondary}>Line</span>
        <select value={lineId} onChange={(e) => setLineId(e.target.value)} disabled={busy}
          className={`px-1.5 py-1 text-xs rounded border ${theme.border} ${theme.bg} ${theme.text}`}>
          {free.map((l) => <option key={l.id} value={l.id}>{lineLabel(l)}</option>)}
        </select>
      </label>
      <Choices theme={theme} name="new" value={value} onChange={setValue} profiles={profiles} disabled={busy} />
      <span>
        <button onClick={() => run(() => api.attach(lineId, { projectId: project.id, profileId: value.profileId || null, access: value.access }),
          `Put ${project.name} on the line.`)} disabled={busy}
        className="px-2 py-1 text-xs rounded bg-blue-500 text-white disabled:opacity-50">Put on the line</button>
      </span>
    </div>
  );
}

/**
 * A project's Phone tab (members-only lines §5.3). Lists every line the project is on, each with the controls the line's
 * `can` allows (a maintainer changes or removes the attachment without managing the line), plus a form to put the
 * project on a free line this person manages. Only enabled profiles are offered. A refusal shows the server's notice
 * and reloads the lines, so a control the server no longer allows disappears.
 */
export default function PhoneTab({ theme, apiHost, apiPort, project, showToast }) {
  const api = useMemo(() => phoneLinesApi(apiHost, apiPort), [apiHost, apiPort]);
  const [lines, setLines] = useState(null);
  const [profiles, setProfiles] = useState([]);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setLines(await api.lines());
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [api]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    (async () => {
      try {
        const res = await apiFetch(apiHost, apiPort, '/v1/chat/profiles');
        const body = res?.ok ? await res.json() : null;
        if (Array.isArray(body?.profiles)) setProfiles(body.profiles);
      } catch {
        // only the default profile is offered
      }
    })();
  }, [apiHost, apiPort]);

  const run = async (fn, ok) => {
    setBusy(true);
    try {
      await fn();
      showToast(ok, 3000);
    } catch (e) {
      showToast(e.message, 5000);
    } finally {
      setBusy(false);
      await load();
    }
  };

  if (error && !lines) {
    return (
      <div role="alert" className="flex items-center gap-2 text-xs text-red-500">
        <span>{error}</span>
        <button onClick={load} className="underline">Retry</button>
      </div>
    );
  }
  if (!lines) return <p className={`text-xs ${theme.textMuted}`}>Loading…</p>;

  const here = lines.filter((l) => l.project?.id === project.id);
  const shared = lines.filter((l) => l.can.manage && l.routing === 'assigned' && l.project?.id !== project.id);
  const free = lines.filter((l) => l.can.attach);
  return (
    <div className="flex flex-col gap-3">
      {busy && <Loader2 size={12} className="animate-spin" />}
      {shared.length > 0 && (
        <section className={`flex flex-col gap-2 p-2 rounded border text-xs ${theme.border}`}>
          <h3 className="font-bold">Shared verified lines</h3>
          <p className={theme.textSecondary}>Only members of this project can select it after phone verification.</p>
          {shared.map((line) => {
            const assigned = line.assignedProjects?.some((p) => p.id === project.id);
            return (
              <label key={line.id} className="flex items-center gap-2 min-h-9">
                <input type="checkbox" checked={!!assigned} disabled={busy}
                  onChange={() => run(() => api.assign(line.id, project.id, !assigned),
                    assigned ? `Removed ${project.name} from ${line.name}.` : `Assigned ${project.name} to ${line.name}.`)} />
                {lineLabel(line)}
              </label>
            );
          })}
        </section>
      )}
      {here.length > 0 && (
        <ul className="flex flex-col gap-2">
          {here.map((l) => (
            <AttachedLine key={l.id} theme={theme} line={l} project={project} profiles={profiles} busy={busy} run={run} api={api} />
          ))}
        </ul>
      )}
      {free.length > 0 ? (
        <PutOnLine key={free.map((l) => l.id).join()} theme={theme} free={free} project={project} profiles={profiles} busy={busy} run={run} api={api} />
      ) : (
        here.length === 0 && shared.length === 0 && (
          <p className={`text-xs ${theme.textSecondary}`}>You don&apos;t manage a free line. An admin can make you a line&apos;s manager.</p>
        )
      )}
    </div>
  );
}
