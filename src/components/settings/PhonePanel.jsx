import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';
import { refusal } from '../../lib/phoneApi';

const BASE = '/v1/auth/me/phone';

function dateLabel(iso) {
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

// A PIN is keyed on a phone keypad: digits only, at most eight.
const digits = (value) => value.replace(/\D/g, '').slice(0, 8);

/**
 * Settings, Phone: the person's phone id and PIN, which sign them in on a members-only phone line (spec 5.4).
 * The id is shown as text, because a leading zero is part of it. The PIN is typed twice into masked fields, sent once,
 * and then forgotten here: the page never holds it after the answer, and the server never sends it back.
 */
export function PhonePanel({ theme, apiHost, apiPort }) {
  const [me, setMe] = useState(null);               // {phoneId, pinSet, pinSetAt}
  const [loadError, setLoadError] = useState(null);
  const [editing, setEditing] = useState(false);
  const [pin, setPin] = useState('');
  const [again, setAgain] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch(apiHost, apiPort, BASE);
        if (!res.ok) throw await refusal(res);
        const body = await res.json();
        if (!cancelled) setMe(body);
      } catch (e) {
        if (!cancelled) setLoadError(e.message || 'Could not load your phone id.');
      }
    })();
    return () => { cancelled = true; };
  }, [apiHost, apiPort]);

  const send = async (path, opts) => {
    setBusy(true);
    setError(null);
    try {
      const res = await apiFetch(apiHost, apiPort, `${BASE}${path}`, opts);
      if (!res.ok) throw await refusal(res);
      setMe(await res.json());
      setPin('');
      setAgain('');
      setEditing(false);
    } catch (e) {
      setError(e.message || 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const save = () => {
    if (pin !== again) { setError('The two PINs differ.'); return; }
    send('/pin', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pin }) });
  };

  const remove = () => {
    if (!window.confirm("Remove your PIN? Members-only lines won't let you in until you set a new one.")) return;
    send('/pin', { method: 'DELETE' });
  };

  if (loadError) return <p role="alert" className="text-xs text-red-500">{loadError}</p>;
  if (!me) return <p className={`text-xs ${theme.textMuted}`}>Loading…</p>;

  const field = `w-full text-sm px-3 py-2 rounded-lg border ${theme.border} ${theme.bgTertiary} ${theme.text}`;
  const button = `text-xs font-bold px-3 py-2 rounded-lg border ${theme.border} ${theme.bgTertiary} ${theme.text} ${theme.hover} disabled:opacity-40`;
  const showForm = !me.pinSet || editing;
  return (
    <>
      <section className="flex flex-col gap-1">
        <h3 className={`text-[10px] font-bold uppercase tracking-wider ${theme.textMuted}`}>Your phone id</h3>
        <p className={`text-2xl font-bold tabular-nums tracking-widest ${theme.text}`}>{me.phoneId}</p>
        <p className={`text-xs ${theme.textSecondary}`}>
          On a members-only phone line, key in your phone id, then #, then your PIN, then #.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        {me.pinSet && <p className={`text-xs ${theme.text}`}>PIN set on {dateLabel(me.pinSetAt)}</p>}
        {showForm ? (
          <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
            <label className={`flex flex-col gap-1 text-xs font-bold ${theme.text}`}>
              New PIN
              <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={pin}
                onChange={(e) => setPin(digits(e.target.value))} className={field} />
            </label>
            <label className={`flex flex-col gap-1 text-xs font-bold ${theme.text}`}>
              Same PIN again
              <input type="password" inputMode="numeric" autoComplete="new-password" maxLength={8} value={again}
                onChange={(e) => setAgain(digits(e.target.value))} className={field} />
            </label>
            <p className={`text-[10px] ${theme.textMuted}`}>4 to 8 digits, not one digit repeated or a straight run like 1234.</p>
            <div className="flex gap-2">
              <button type="submit" disabled={busy || pin === ''} className={button}>{me.pinSet ? 'Save new PIN' : 'Set PIN'}</button>
              {editing && <button type="button" onClick={() => { setEditing(false); setPin(''); setAgain(''); setError(null); }} className={button}>Cancel</button>}
            </div>
          </form>
        ) : (
          <div className="flex gap-2">
            <button type="button" onClick={() => setEditing(true)} className={button}>Change PIN</button>
            <button type="button" onClick={remove} disabled={busy} className={button}>Remove PIN</button>
          </div>
        )}
        {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
      </section>
    </>
  );
}
