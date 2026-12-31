import { APP_VERSION } from '../../lib/appIdentity';
import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleCheck, TriangleAlert, CircleAlert, CircleMinus, RefreshCw } from 'lucide-react';
import { apiFetch } from '../../utils/apiFetch';

/**
 * Admin console: Overview (spec §4.1). The server runs a handful of health
 * checks when this section opens (each with its own short timeout) and says,
 * one line per check, what is fine and what is not. A check that belongs to a
 * section has an Open link that goes there, so the way from "something is
 * wrong" to the control that fixes it is one click.
 *
 * The state is always a word, never colour alone: a colour-blind admin, or a
 * screen reader, gets the same answer.
 */

const STATE = {
  ok: { word: 'OK', Icon: CircleCheck, cls: 'text-teal-800 bg-teal-50 dark:text-teal-200 dark:bg-teal-950' },
  warn: { word: 'Warning', Icon: TriangleAlert, cls: 'text-amber-900 bg-amber-100 dark:text-amber-200 dark:bg-amber-950' },
  error: { word: 'Problem', Icon: CircleAlert, cls: 'text-red-800 bg-red-100 dark:text-red-200 dark:bg-red-950' },
  off: { word: 'Off', Icon: CircleMinus, cls: 'text-slate-700 bg-slate-100 dark:text-slate-200 dark:bg-slate-700' },
};

const fmtWindow = (n) => (n === null || n === undefined ? 'Unknown' : `${n.toLocaleString('en-US')} tokens`);

function ContextItems({ theme, items }) {
  return (
    <div role="region" aria-label="Model context windows" tabIndex={0} className="overflow-x-auto mt-3">
    <table className="text-xs w-full min-w-[28rem]">
      <thead>
        <tr className={`${theme.textMuted} text-left`}>
          <th className="py-2 pr-2">Model</th>
          <th className="py-2 pr-2">Window</th>
          <th className="py-2 pr-2">Where it came from</th>
          <th className="py-2">Room</th>
        </tr>
      </thead>
      <tbody>
        {items.map((it) => (
          <tr key={it.model} className={`border-t ${theme.border}`}>
            <td className="py-2 pr-2 break-all">{it.model}</td>
            <td className="py-2 pr-2 whitespace-nowrap">{fmtWindow(it.window)}</td>
            <td className="py-2 pr-2">{it.source}</td>
            <td className="py-2">{it.enough ? 'Yes' : 'No'}</td>
          </tr>
        ))}
      </tbody>
    </table>
    </div>
  );
}

export function OverviewSection({ theme, apiHost, apiPort, sectionLabel, onOpenSection }) {
  const [totals, setTotals] = useState(null);
  const [checks, setChecks] = useState(null);   // null until an answer arrives
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const latest = useRef(0);   // only the newest request may write; an older answer is stale

  const load = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const res = await apiFetch(apiHost, apiPort, '/v1/admin/overview');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      if (mine !== latest.current) return;
      setChecks(body.checks);
      setTotals(body.totals);
      setFailed(false);
    } catch {
      if (mine !== latest.current) return;
      setFailed(true);
    }
    setLoading(false);
  }, [apiHost, apiPort]);

  useEffect(() => {
    load();
    return () => { latest.current += 1; };   // leaving the section drops an answer still on its way
  }, [load]);

  const checkAgain = () => { setLoading(true); load(); };

  const flagged = checks?.filter(c => c.state === 'warn' || c.state === 'error').length;
  const summary = !checks?.length ? 'No checks available.' : flagged
    ? `Checks needing attention · ${flagged} of ${checks.length}`
    : 'No problems reported.';

  return (
    <section className="flex flex-col gap-3" aria-label="Overview">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-semibold">Overview</h2>
          <p role="status" className={`text-sm ${theme.textSecondary}`}>
            {loading ? 'Checking…' : failed ? "Couldn't run the checks." : summary}
          </p>
        </div>
        <button
          onClick={checkAgain}
          disabled={loading}
          className={`inline-flex items-center gap-2 text-sm font-semibold px-3 text-blue-600 min-h-11 disabled:opacity-60 rounded-lg border ${theme.border} ${theme.bgSecondary} ${theme.hover}`}
        >
          <RefreshCw size={15} aria-hidden="true" /> Check again
        </button>
      </div>
      {totals && !failed && !loading && <>
        <div className={`grid grid-cols-2 sm:grid-cols-4 gap-3 border-y py-3 ${theme.border}`}>
          {[
            ['Active people', totals.active, 'people'], ['Pending', totals.pending, 'people'],
            ['Projects', totals.projects, 'projects'], ['Documents', totals.documents, 'documents'],
            ['Document size', (totals.bytes / 1048576).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' MiB', 'documents'],
            ['Failed documents', totals.failed, 'documents'], ['Tokens today (UTC)', totals.tokens, 'usage'],
            ['App version', APP_VERSION, 'deployment'],
          ].map(([label, value, tab]) => <button key={label} onClick={() => onOpenSection(tab)}
            className={`text-left text-xs min-h-11 p-2 rounded-lg ${theme.hover}`}>
            <span className={theme.textSecondary}>{label}</span>
            <strong className="block text-lg">{value.toLocaleString()}</strong>
          </button>)}
        </div>
      </>}
      {!loading && !failed && checks.length > 0 && (
        <ul className={`rounded-xl border ${theme.border} ${theme.bgSecondary}`}>
          {checks.map((c) => {
            const state = STATE[c.state] ?? { word: c.state, Icon: CircleMinus, cls: '' };
            return (
              <li key={c.id} className={`min-w-0 p-4 border-b last:border-b-0 ${theme.border} text-sm`}>
                <div className="admin-check">
                  <span className={`inline-flex gap-1 items-center rounded-lg px-2 py-1 text-xs font-semibold ${state.cls || theme.textMuted}`}>
                    <state.Icon aria-hidden="true" size={14} />{state.word}
                  </span>
                  <h3 className="font-semibold">{c.title}</h3>
                  <p className={theme.textSecondary}>{c.summary}</p>
                  {c.section && (
                    <button onClick={() => onOpenSection(c.section, c.id)} className="text-blue-600 font-semibold hover:underline min-h-11 text-left">
                      Open {sectionLabel(c.section)}
                    </button>
                  )}
                </div>
                {Array.isArray(c.items) && c.items.length > 0 && <ContextItems theme={theme} items={c.items} />}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
