import { useEffect, useState } from 'react';

const action = 'min-h-10 underline underline-offset-2 disabled:opacity-50';
const field = 'max-w-full rounded border bg-transparent p-2';

function Preview({ load, children, label }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function toggle() {
    if (result) return setResult(null);
    setLoading(true);
    setError('');
    try { setResult(await load()); } catch (e) { setError(e.message); }
    finally { setLoading(false); }
  }
  return (
    <div className="min-w-0">
      <button className={action} aria-expanded={!!result} disabled={loading} onClick={toggle}>
        {loading ? 'Loading…' : result ? 'Hide ' + label : label}
      </button>
      {error && <p role="alert">{error}</p>}
      {result && children(result)}
    </div>
  );
}

function Changes({ load }) {
  return (
    <Preview load={load} label="Compare text">
      {({ lines }) => lines.length ? (
        <>
          <p>Extracted text only. − removed, + added.</p>
          <pre tabIndex={0} className="max-h-64 overflow-auto whitespace-pre-wrap break-all text-xs">
            {lines.map((line, i) => (
              <span key={i} className={line.startsWith('+') ? 'bg-green-500/20' : line.startsWith('-') ? 'bg-red-500/20' : ''}>
                {line}{'\n'}
              </span>
            ))}
          </pre>
        </>
      ) : <p>Extracted text is identical.</p>}
    </Preview>
  );
}

export function Compare({ versions, load }) {
  const [before, setBefore] = useState(versions[1].version);
  const [after, setAfter] = useState(versions[0].version);
  return (
    <div className="text-xs">
      <div className="flex flex-wrap gap-2">
        {[[before, setBefore, 'From'], [after, setAfter, 'To']].map(([value, set, label]) => (
          <label key={label}>{label}{' '}
            <select className={field} value={value} onChange={(e) => set(Number(e.target.value))}>
              {versions.map((v) => <option key={v.version} value={v.version}>v{v.version}</option>)}
            </select>
          </label>
        ))}
      </div>
      {before !== after && <Changes key={before + '-' + after} load={() => load(before, after)} />}
    </div>
  );
}

const mib = 1048576;

function Policy({ data, busy, save }) {
  function submit(e) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const prune = form.has('prune');
    const count = Number(form.get('count')) || null;
    if (prune && (!data.prune_versions || count !== data.max_versions)
        && !window.confirm('At the limit, each new version will permanently remove the oldest eligible previous version. Enable automatic removal?')) return;
    save({
      max_bytes: form.get('size') ? Math.ceil(Number(form.get('size')) * mib) : null,
      max_versions: count,
      prune_versions: prune,
      review_required: form.has('review'),
    });
  }
  return (
    <form className="flex flex-col gap-2 items-start" onSubmit={submit}>
      <label><input type="checkbox" name="review" defaultChecked={data.review_required} /> Require review for contributor updates</label>
      <div className="flex flex-wrap gap-2">
        <label>Storage (MiB) <input className={field + ' w-28'} name="size" type="number" min={1 / mib} step="any"
          max={Number.MAX_SAFE_INTEGER / mib} defaultValue={data.max_bytes ? data.max_bytes / mib : ''} placeholder="Unlimited" /></label>
        <label>Versions per file <input className={field + ' w-28'} name="count" type="number" min="1" max="1000000"
          defaultValue={data.max_versions ?? ''} placeholder="Unlimited" /></label>
      </div>
      <label><input type="checkbox" name="prune" defaultChecked={data.prune_versions} /> Automatically remove the oldest eligible version at the limit</label>
      <p>Leave limits blank for unlimited storage or versions. Automatic removal requires a limit of at least two versions.
        It skips the current file and files in snapshots. If nothing qualifies, the update stops.</p>
      <button disabled={busy} className={action}>Save project settings</button>
    </form>
  );
}

export default function ProjectHistory({ theme, api, project, busy, run, onOpenDoc }) {
  const [open, setOpen] = useState(false);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const { id, my_role: role } = project;
  const manage = role === 'owner' || role === 'maintainer';
  useEffect(() => {
    if (!open || busy) return;
    let live = true;
    api.history(id).then((value) => {
      if (live) { setData(value); setError(''); }
    }).catch((e) => { if (live) setError(e.message); });
    return () => { live = false; };
  }, [open, busy, api, id, role, revision]);

  return (
    <details className={`rounded-lg border px-3 text-sm break-words ${theme.border}`} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer py-3 font-medium">Reviews, snapshots and storage</summary>
      {open && (
        <div className="pb-3">
          <button className={action} disabled={busy} onClick={() => setRevision((n) => n + 1)}>Refresh history</button>
          {error ? <p role="alert">{error}</p> : !data ? <p role="status">Loading…</p> : (
            <div className="flex flex-col gap-3">
              <section>
                <h4 className="font-semibold">Pending reviews ({data.reviews.length})</h4>
                {data.review_required && <p>Contributors can propose changes from Upload new version by choosing a library file.</p>}
                {data.reviews.map((r) => (
                  <div key={r.id} className="border-b py-2">
                    <p>{r.target} v{r.base} → {r.name}</p>
                    {r.note && <p>{r.note}</p>}
                    {r.stale && <p>The version changed. Submit a fresh proposal.</p>}
                    {manage && !r.stale && <Changes load={() => api.preview(id, r.id)} />}
                    <div className="flex flex-wrap gap-3">
                      {manage && !r.mine && !r.stale && (
                        <button disabled={busy} className={action} onClick={() => run(() => api.decide(id, r.id, true), 'Version approved.')}>Approve and publish</button>
                      )}
                      <button disabled={busy} className={action} onClick={() => run(() => api.decide(id, r.id, false), 'Proposal closed.')}>
                        {r.mine ? 'Withdraw' : 'Decline'}
                      </button>
                    </div>
                  </div>
                ))}
              </section>
              <section>
                <h4 className="font-semibold">Snapshots ({data.snapshots.length})</h4>
                <p>Snapshots keep file names and versions even after removal. Only retained files can be opened.</p>
                {manage && (
                  <form className="flex flex-wrap gap-2 py-2" onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const name = form.elements.label.value.trim();
                    if (name && await run(() => api.snapshot(id, name), 'Snapshot created.')) form.reset();
                  }}>
                    <input className={field} name="label" aria-label="Snapshot name" placeholder="Snapshot name" required maxLength={255} />
                    <button className={action} disabled={busy}>Create snapshot</button>
                  </form>
                )}
                {data.snapshots.map((s) => (
                  <div key={s.id} className="border-b">
                    <p>{s.label} · {new Date(s.taken_at).toLocaleString()} · {s.count} files</p>
                    <Preview label="View files" load={() => api.manifest(id, s.id)}>
                      {(items) => items.length ? items.map((item) => (
                        <div key={item.id}>
                          <button className={action} disabled={!item.doc_id}
                            onClick={() => onOpenDoc?.({ doc_id: item.doc_id, file_name: item.name })}>
                            {item.name} v{item.version}{!item.doc_id && ' (removed)'}
                          </button>
                        </div>
                      )) : <p>No documents.</p>}
                    </Preview>
                    {manage && s.count > 0 && <button className={action + ' mr-4'} disabled={busy} onClick={() => {
                      if (window.confirm('Restore names and retained files from “' + s.label + '”? Changed files get new versions under your retention settings. Files added later stay in place.')) {
                        run(() => api.restoreSnapshot(id, s.id), ({ changed }) => changed
                          ? 'Restored ' + changed + (changed === 1 ? ' file.' : ' files.') : 'Files already match this snapshot.');
                      }
                    }}>Restore snapshot</button>}
                    {manage && <button className={action} disabled={busy} onClick={() => {
                      if (window.confirm('Delete snapshot “' + s.label + '”? Files will stay in the project.')) {
                        run(() => api.deleteSnapshot(id, s.id), 'Snapshot deleted.');
                      }
                    }}>Delete snapshot</button>}
                  </div>
                ))}
              </section>
              <h4 className="font-semibold">Storage used · {(data.used_bytes / mib).toLocaleString()} MiB</h4>
              {role === 'owner' && <Policy data={data} busy={busy}
                save={(body) => run(() => api.savePolicy(id, body), 'Project settings saved.')} />}
            </div>
          )}
        </div>
      )}
    </details>
  );
}
