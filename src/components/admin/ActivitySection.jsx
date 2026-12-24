import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';
import { formatMoment } from '../../lib/zoneFormat';

function useAdminData(host, port, path) {
  const [result, setResult] = useState(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    apiFetch(host, port, path).then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(data => {
      if (active) setResult({ path, data });
    }).catch(() => {
      if (active) setResult({ path, failed: true });
    });
    return () => { active = false; };
  }, [host, port, path, retry]);
  if (result?.path !== path) return { message: <p role="status">Loading…</p> };
  if (result.failed) return { message: <p role="alert">Could not load details. <button
    className="min-h-11 md:min-h-0 underline" onClick={() => setRetry(n => n + 1)}>Retry</button></p> };
  return result;
}

const display = value => Array.isArray(value) ? value.join(', ') || 'none' : String(value ?? '—');

function Events({ rows, zone }) {
  if (!rows.length) return <p>No recorded changes.</p>;
  return <ol className="divide-y divide-current/15">
    {rows.map(row => <li key={row.id} className="py-3 wrap-anywhere">
      <div className="flex flex-wrap justify-between gap-1">
        <strong>{[row.action, row.subject, row.project].filter(Boolean).join(' · ')}</strong>
        <time dateTime={row.at}>{formatMoment(row.at, zone)}</time>
      </div>
      <p>By {row.actor}</p>
      {Object.entries(row.changes).map(([key, [old, next]]) => <p key={key}>
        {key.replaceAll('_', ' ')} · {display(old)} → {display(next)}
      </p>)}
    </li>)}
  </ol>;
}

export function AccountDetails({ apiHost, apiPort, userId, zone }) {
  const { data, message } = useAdminData(apiHost, apiPort, '/v1/admin/users/' + encodeURIComponent(userId) + '/details');
  if (message) return message;
  return <div className="grid gap-4 md:grid-cols-2 text-xs py-3">
    <div><h4 className="font-semibold">Project memberships</h4>
      <ul className="max-h-48 overflow-auto">
        {data.memberships.map((m, i) => <li key={i} className="py-1 wrap-anywhere">{m.name} · {m.role}
          {m.sole_owner && <strong> · Sole owner</strong>}</li>)}
      </ul>
      {!data.memberships.length && 'No memberships.'}
      <p className="mt-2">Deleting this account would remove {data.entries} library entries.
        {' '}{data.exclusive} documents have no other holder. Projects stay, including those with a sole owner.</p>
    </div>
    <div><h4 className="font-semibold">Recent changes</h4><Events rows={data.activity} zone={zone} /></div>
  </div>;
}

export function ActivitySection({ apiHost, apiPort, zone }) {
  const [pages, setPages] = useState([]);
  const before = pages.at(-1);
  const { data, message } = useAdminData(apiHost, apiPort, '/v1/admin/activity' + (before ? '?before=' + before : ''));
  return <section aria-label="Activity log" className="text-sm">
    <h2 className="text-xl font-semibold">Activity log</h2>
    <p>Accounts, administrator changes to project access, and shared settings.</p>
    <div className="flex gap-4">
      {!!before && <button className="min-h-11 underline" onClick={() => setPages(pages.slice(0, -1))}>Newer changes</button>}
      {data?.length === 50 && <button className="min-h-11 underline" onClick={() => setPages([...pages, data.at(-1).id])}>Older changes</button>}
    </div>
    {message || <Events rows={data} zone={zone} />}
  </section>;
}
