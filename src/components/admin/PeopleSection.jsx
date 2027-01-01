import { AccountDetails } from './ActivitySection';
import ChoiceButton from '../ChoiceButton';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { apiFetch } from '../../utils/apiFetch';
import { formatDay } from '../../lib/zoneFormat';

/**
 * People: the user list, the enroll form, per-user budget / project limit /
 * capabilities, and delete. Moved out of AdminConsole unchanged.
 */

const CAPABILITIES = ['reader', 'chat', 'admin', 'docling', 'talk'];

const PAGE = 50;               // rows per request; the server's default page too
const MAX_PAGE = 200;          // the server's ceiling for `limit`
const SEARCH_DELAY_MS = 300;   // typing pauses this long before a search is sent

// How many people match, before paging: the server's X-Total-Count. A server
// (or a mock) that sends none is taken to have sent everything.
function totalOf(res, rows) {
  const header = res.headers?.get?.('X-Total-Count');
  const n = header == null ? NaN : Number(header);
  return Number.isFinite(n) ? n : rows.length;
}

// A capability is a Keycloak realm role; a realm imported before a role was
// added to the export lacks it, and the app can't create roles (no
// manage-realm), so say which one to create. null for any other refusal.
function roleMissingMessage(body) {
  const detail = body?.detail;
  if (detail?.reason !== 'kc_role_missing') return null;
  return `Keycloak has no “${detail.role}” role yet. Create it in the Keycloak admin console (Realm roles → Create role, name: ${detail.role}), then try again.`;
}

// Per-user budget editor. PATCH exclude_unset semantics: the field is only
// sent when the admin presses Set — empty = explicit clear (null →
// deployment default), 0 = unlimited, number = tokens/day. The parent keys
// this component on the server-side budget value, so a refresh after a
// successful PATCH remounts it and the input re-syncs without an effect.
function BudgetField({ u, theme, onSet }) {
  const [val, setVal] = useState(u.inference_daily_token_budget === null ? '' : String(u.inference_daily_token_budget));
  return (
    <span className="flex items-center gap-1 shrink-0">
      <input
        type="number" min="0" value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="default"
        aria-label={`Budget for ${u.email}`}
        title="empty = default, 0 = unlimited"
        className={`min-h-11 md:min-h-0 px-1.5 py-0.5 text-xs rounded border ${theme.border} ${theme.bg} w-20`}
      />
      <span aria-hidden="true" className={`text-xs ${theme.textMuted}`}>tokens/day</span>
      <button onClick={() => onSet(u, val)} className="min-h-11 md:min-h-0 text-xs underline">Set</button>
    </span>
  );
}

// Per-user project limit (A0 §5). Same semantics as the budget: empty =
// deployment default (PROJECT_LIMIT_PER_USER), 0 = unlimited.
function ProjectLimitField({ u, theme, onSet }) {
  const [val, setVal] = useState(u.project_limit == null ? '' : String(u.project_limit));
  return (
    <span className="flex items-center gap-1 shrink-0">
      <input
        type="number" min="0" value={val}
        onChange={(e) => setVal(e.target.value)}
        placeholder="default"
        aria-label={`Project limit for ${u.email}`}
        title="projects this person may create; empty = default, 0 = unlimited"
        className={`min-h-11 md:min-h-0 px-1.5 py-0.5 text-xs rounded border ${theme.border} ${theme.bg} w-16`}
      />
      <span aria-hidden="true" className={`text-xs ${theme.textMuted}`}>projects</span>
      <button onClick={() => onSet(u, val)} aria-label={`Set project limit for ${u.email}`} className="min-h-11 md:min-h-0 text-xs underline">Set</button>
    </span>
  );
}

export function PeopleSection({ theme, apiHost, apiPort, currentUserId, showToast, zone = 'UTC' }) {
  const [users, setUsers] = useState(null);

  // Search. `query` is what the box shows; `term` follows it 300 ms after typing stops,
  // and is what is sent. Status and capability apply at once.
  const [query, setQuery] = useState('');
  const [term, setTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [capFilter, setCapFilter] = useState('');
  const [total, setTotal] = useState(0);
  const [loadFailed, setLoadFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  // Sequence number of the newest list request. An answer carrying an older number is
  // dropped, so a slow reply to "ad" can never overwrite the list for "ada".
  const latest = useRef(0);
  const loadedCount = useRef(0);   // rows on screen, so a reload after an edit keeps them

  // Enroll form
  const [enrollEmail, setEnrollEmail] = useState('');
  const [enrollName, setEnrollName] = useState('');
  const [enrollUsername, setEnrollUsername] = useState('');
  const [enrollFirst, setEnrollFirst] = useState('');
  const [enrollLast, setEnrollLast] = useState('');
  const [enrollStatus, setEnrollStatus] = useState('pending');
  const [enrollBudget, setEnrollBudget] = useState('');
  const [enrollCaps, setEnrollCaps] = useState({ reader: false, chat: false, admin: false, docling: false, talk: false });
  const [enrollNote, setEnrollNote] = useState(null); // { kind: 'ok'|'err', text }
  const [enrolling, setEnrolling] = useState(false); // POST in flight → busy button

  // Delete flow
  const [deleteTarget, setDeleteTarget] = useState(null); // user id
  const [deleteTyped, setDeleteTyped] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setTerm(query.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [query]);

  useEffect(() => { loadedCount.current = users?.length ?? 0; }, [users]);

  const pageUrl = useCallback((offset, limit) => {
    const params = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (term) params.set('q', term);
    if (statusFilter) params.set('status', statusFilter);
    if (capFilter) params.set('capability', capFilter);
    return `/v1/admin/users?${params}`;
  }, [term, statusFilter, capFilter]);

  // Loads from the top with the current search. After an edit (fresh = false) it asks for as
  // many rows as are on screen, so pages opened with Show more don't collapse back to 50.
  const loadUsers = useCallback(async (fresh = false) => {
    const mine = ++latest.current;
    try {
      const limit = fresh ? PAGE : Math.min(MAX_PAGE, Math.max(PAGE, loadedCount.current));
      const res = await apiFetch(apiHost, apiPort, pageUrl(0, limit));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      if (mine !== latest.current) return;
      setUsers(rows);
      setTotal(totalOf(res, rows));
      setLoadFailed(false);
    } catch (e) {
      if (mine !== latest.current) return;
      setUsers([]);
      setTotal(0);
      setLoadFailed(true);
      showToast(`Could not load users: ${e.message}`, 5000);
    }
  }, [apiHost, apiPort, showToast, pageUrl]);

  // Runs on mount and whenever the search changes.
  useEffect(() => { loadUsers(true); }, [loadUsers]);

  const showMore = async () => {
    const mine = latest.current;
    setLoadingMore(true);
    try {
      const res = await apiFetch(apiHost, apiPort, pageUrl(users.length, PAGE));
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rows = await res.json();
      if (mine !== latest.current) return;   // the search changed while this was in flight
      setUsers((prev) => {
        const have = new Set(prev.map((u) => u.id));
        return [...prev, ...rows.filter((u) => !have.has(u.id))];
      });
      setTotal(totalOf(res, rows));
    } catch (e) {
      if (mine === latest.current) showToast(`Could not load more: ${e.message}`, 5000);
    } finally {
      setLoadingMore(false);
    }
  };

  const patchUser = async (id, body) => {
    try {
      const res = await apiFetch(apiHost, apiPort, `/v1/admin/users/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 409) {
        const refusal = await res.json().catch(() => null);
        if (refusal?.detail?.reason === 'last_active_admin') {
          showToast('Keep at least one active administrator.', 5000);
          return;
        }
        const missing = roleMissingMessage(refusal);
        if (missing) { showToast(missing, 8000); return; }
      }
      if (res.status === 502) {
        const refusal = await res.json().catch(() => null);
        if (refusal?.detail?.reason === 'kc_role_sync_failed' ||
            refusal?.detail === 'Keycloak role sync failed; capabilities unchanged') {
          showToast('Permissions were not saved. Check Keycloak administration in Admin → Overview.', 8000);
          return;
        }
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      await loadUsers();
      return true;
    } catch (e) {
      showToast(`Update failed: ${e.message}`, 5000);
    }
  };

  const toggleEnrollCap = (cap) =>
    setEnrollCaps((prev) => ({ ...prev, [cap]: !prev[cap] }));

  const submitEnroll = async (e) => {
    e.preventDefault();
    if (!enrollEmail.trim()) return;
    const body = { email: enrollEmail.trim() };
    if (enrollName.trim()) body.display_name = enrollName.trim();
    if (enrollUsername.trim()) body.username = enrollUsername.trim();
    if (enrollFirst.trim()) body.first_name = enrollFirst.trim();
    if (enrollLast.trim()) body.last_name = enrollLast.trim();
    if (enrollStatus !== 'pending') body.status = enrollStatus;
    const budget = enrollBudget.trim();
    if (budget !== '') body.inference_daily_token_budget = Number(budget);
    const caps = CAPABILITIES.filter((cap) => enrollCaps[cap]);
    if (caps.length) body.capabilities = caps;
    if (caps.includes('admin') && !window.confirm(`Enroll ${body.email} with full administrator access?`)) return;
    setEnrolling(true);
    try {
      const res = await apiFetch(apiHost, apiPort, '/v1/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.status === 409) {
        const missing = roleMissingMessage(await res.json().catch(() => null));
        setEnrollNote({ kind: 'err', text: missing ?? 'That email is already taken.' });
        return;
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      // { user, onboarding, temp_password? } (current contract). A response
      // without an onboarding field (e.g. an older/simpler mock) falls back
      // to the original claim-by-email copy below.
      const data = await res.json().catch(() => null);
      const onboarding = data?.onboarding;
      let text;
      if (onboarding === 'temp_password' && data?.temp_password) {
        text = `Enrolled ${enrollEmail.trim()} — temp password: ${data.temp_password} (share this once).`;
      } else if (onboarding === 'email') {
        text = `Enrolled ${enrollEmail.trim()} — invite emailed.`;
      } else if (onboarding === 'manual') {
        text = `Enrolled ${enrollEmail.trim()} — create this user in Keycloak — links on first verified-email login.`;
      } else {
        text = `Enrolled ${enrollEmail.trim()} — have the user log in with this exact verified email to claim the account.`;
      }
      setEnrollNote({ kind: 'ok', text });
      setEnrollEmail(''); setEnrollName(''); setEnrollBudget('');
      setEnrollUsername(''); setEnrollFirst(''); setEnrollLast('');
      setEnrollStatus('pending');
      setEnrollCaps({ reader: false, chat: false, admin: false, docling: false, talk: false });
      await loadUsers();
    } catch (e) {
      setEnrollNote({ kind: 'err', text: `Enroll failed: ${e.message}` });
    } finally {
      setEnrolling(false);
    }
  };

  const setBudget = async (u, raw) => {
    const trimmed = raw.trim();
    // Empty = deployment default (explicit null clear); 0 = unlimited.
    const value = trimmed === '' ? null : Number(trimmed);
    if (trimmed !== '' && (!Number.isInteger(value) || value < 0)) {
      showToast('Budget must be a whole number ≥ 0 (empty = default, 0 = unlimited).', 4000);
      return;
    }
    if (value === 0 && !window.confirm(`Allow unlimited daily tokens for ${u.email}?`)) return;
    await patchUser(u.id, { inference_daily_token_budget: value });
  };

  const setProjectLimit = async (u, raw) => {
    const trimmed = raw.trim();
    const value = trimmed === '' ? null : Number(trimmed);
    if (trimmed !== '' && (!Number.isInteger(value) || value < 0)) {
      showToast('Project limit must be a whole number ≥ 0 (empty = default, 0 = unlimited).', 4000);
      return;
    }
    if (value === 0 && !window.confirm(`Allow unlimited projects for ${u.email}?`)) return;
    await patchUser(u.id, { project_limit: value });
  };

  const confirmDelete = async (u) => {
    try {
      const res = await apiFetch(apiHost, apiPort, `/v1/admin/users/${encodeURIComponent(u.id)}`, {
        method: 'DELETE',
      });
      if (res.status === 409) {
        const body = await res.json().catch(() => ({}));
        const reason = body?.detail?.reason;
        const msg = reason === 'self' ? 'You cannot delete your own account.'
          : reason === 'seed_admin' ? 'The seed admin row cannot be deleted.'
          : reason === 'last_active_admin' ? 'Cannot delete the last active admin.'
          : 'Delete refused by the server.';
        showToast(msg, 5000);
        setDeleteTarget(null); setDeleteTyped('');
        return;
      }
      if (!res.ok && res.status !== 204) throw new Error(`HTTP ${res.status}`);
      setDeleteTarget(null); setDeleteTyped('');
      showToast(`Deleted ${u.email} — their library and chat history were removed; projects they belonged to stay (ownerless ones appear under Projects).`, 6000);
      await loadUsers();
    } catch (e) {
      showToast(`Delete failed: ${e.message}`, 5000);
    }
  };

  const [expanded, setExpanded] = useState(null);
  const sectionTitle = 'text-xs font-bold uppercase tracking-wider text-blue-500';

  return (
      <section className="flex flex-col gap-3" aria-label="Users">
        <h2 className={sectionTitle}>Users</h2>

        <details>
          <summary className="min-h-11 md:min-h-0 cursor-pointer font-semibold text-sm">Enroll a person</summary>
        <form onSubmit={submitEnroll} className={`flex flex-wrap items-center gap-2 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}>
          <input
            type="email" required value={enrollEmail}
            onChange={(e) => setEnrollEmail(e.target.value)}
            placeholder="email (required)"
            aria-label="Enroll email"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-w-[180px]`}
          />
          <input
            type="text" value={enrollName}
            onChange={(e) => setEnrollName(e.target.value)}
            placeholder="display name"
            aria-label="Enroll display name"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-w-[120px]`}
          />
          <input type="text" value={enrollUsername} onChange={(e) => setEnrollUsername(e.target.value)}
            placeholder="username" aria-label="Enroll username"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-w-[100px]`} />
          <input type="text" value={enrollFirst} onChange={(e) => setEnrollFirst(e.target.value)}
            placeholder="first name" aria-label="Enroll first name"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-w-[100px]`} />
          <input type="text" value={enrollLast} onChange={(e) => setEnrollLast(e.target.value)}
            placeholder="last name" aria-label="Enroll last name"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-w-[100px]`} />
          <select
            value={enrollStatus} onChange={(e) => setEnrollStatus(e.target.value)}
            aria-label="Enroll status"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg}`}
          >
            <option value="pending">pending</option>
            <option value="active">active</option>
            <option value="disabled">disabled</option>
          </select>
          <input
            type="number" min="0" value={enrollBudget}
            onChange={(e) => setEnrollBudget(e.target.value)}
            placeholder="budget (default)"
            aria-label="Enroll budget"
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} w-32`}
          />
          <span className="flex flex-wrap items-center gap-2">
            {CAPABILITIES.map(cap => (
              <ChoiceButton key={cap} selected={!!enrollCaps[cap]} onClick={() => toggleEnrollCap(cap)}>{cap}</ChoiceButton>
            ))}
          </span>
          <button
            type="submit"
            disabled={enrolling}
            className="min-h-11 md:min-h-0 text-xs underline text-blue-500 flex items-center gap-1 disabled:opacity-60 disabled:no-underline"
          >
            {enrolling ? (<><Loader2 size={12} className="animate-spin" /> Enrolling…</>) : 'Enroll'}
          </button>
          {enrollNote && (
            <span className={`text-xs w-full ${enrollNote.kind === 'ok' ? 'text-green-600' : 'text-red-500'}`}>
              {enrollNote.text}
            </span>
          )}
        </form>
        </details>

        {/* Search and filters */}
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="search" value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Name, email or username"
            aria-label="Search people"
            maxLength={200}
            className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg} min-w-[200px] flex-1`}
          />
          <label className="flex items-center gap-1 text-xs">
            <span className={theme.textMuted}>Status</span>
            <select
              value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
              className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg}`}
            >
              <option value="">All</option>
              <option value="active">Active</option>
              <option value="pending">Pending</option>
              <option value="disabled">Disabled</option>
            </select>
          </label>
          <label className="flex items-center gap-1 text-xs">
            <span className={theme.textMuted}>Capability</span>
            <select
              value={capFilter} onChange={(e) => setCapFilter(e.target.value)}
              className={`min-h-11 md:min-h-0 px-2 py-1 text-xs rounded border ${theme.border} ${theme.bg}`}
            >
              <option value="">Any</option>
              {CAPABILITIES.map((cap) => <option key={cap} value={cap}>{cap}</option>)}
            </select>
          </label>
        </div>
        {users !== null && (
          <p role="status" className={`text-xs ${theme.textMuted}`}>Showing {users.length} of {total}</p>
        )}

        {/* User rows */}
        {users === null ? (
          <p className={`text-xs ${theme.textMuted}`}>Loading…</p>
        ) : users.length === 0 && !loadFailed ? (
          <p className={`text-xs ${theme.textMuted}`}>No one matches.</p>
        ) : users.map((u) => {
          const isSelf = u.id === currentUserId;
          const deleting = deleteTarget === u.id;
          return (
            <details key={u.id} name="manage-person" onToggle={e => {
              if (e.currentTarget.open) setExpanded(u.id);
              else {
                setExpanded(current => current === u.id ? null : current);
                if (deleting) { setDeleteTarget(null); setDeleteTyped(''); }
              }
            }} data-testid={`user-row-${u.id}`} className={`flex flex-col gap-1 p-3 rounded-lg border ${theme.border} ${theme.bgSecondary}`}>
              <summary className="min-h-11 md:min-h-0 cursor-pointer text-sm">
                <span className="inline-flex w-[94%] flex-wrap items-center gap-2 align-middle">
                <span className="truncate flex items-center gap-2 max-w-full">
                  <span className="truncate">{u.email}</span>
                  {u.oidc_sub === null && (
                    <span className="text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-500 whitespace-nowrap">
                      awaiting first login
                    </span>
                  )}
                </span>
                <span className={`text-xs ${theme.textMuted} whitespace-nowrap`}>
                  {u.role}/{u.status}{u.created_at ? ` · ${formatDay(u.created_at, zone)}` : ''}
                </span>
                <span className={`text-xs wrap-anywhere ${theme.textSecondary}`}>{(u.capabilities || []).join(' · ')}</span>
                <span className="ms-auto font-semibold underline">{expanded === u.id ? 'Close' : 'Manage'}</span>
                </span>
              </summary>
              <div className={`border-t mt-2 pt-3 space-y-3 ${theme.border}`}>
                <h3 className="text-sm font-semibold wrap-anywhere">{u.display_name || "Account access"}</h3>
                <Permissions key={JSON.stringify(u.capabilities)} user={u} self={isSelf} patch={patchUser} />
                <p className={`text-xs ${theme.textSecondary}`}>Reader opens documents. Chat enables conversations. Talk adds voice to chat. Docling converts documents. Admin manages the entire service.</p>
                <p className="text-xs">Leave a limit blank for the server default. Zero means unlimited.</p>
                <div className="flex flex-wrap gap-3 items-center">
                  <BudgetField
                    key={`${u.id}-${u.inference_daily_token_budget ?? 'null'}`}
                    u={u} theme={theme} onSet={setBudget}
                  />
                  <ProjectLimitField
                    key={`${u.id}-pl-${u.project_limit ?? 'null'}`}
                    u={u} theme={theme} onSet={setProjectLimit}
                  />
                </div>
                {expanded === u.id && <AccountDetails key={JSON.stringify(u)} apiHost={apiHost} apiPort={apiPort} userId={u.id} zone={zone} />}
                <div className={`flex flex-wrap items-center gap-4 border-t pt-2 ${theme.border}`}>
                  <strong className="text-xs">Account actions</strong>
                  {u.status !== 'active' && (
                    <button onClick={() => window.confirm(`Activate access for ${u.email}?`) && patchUser(u.id, { status: 'active' })} className="min-h-11 md:min-h-0 text-xs text-green-600 underline">Activate</button>
                  )}
                  {u.status === 'active' && !isSelf && (
                    <button onClick={() => window.confirm(`Disable access for ${u.email}?`) && patchUser(u.id, { status: 'disabled' })} className="min-h-11 md:min-h-0 text-xs text-red-600 underline">Disable</button>
                  )}
                  {!isSelf && (
                    <button
                      onClick={() => { setDeleteTarget(deleting ? null : u.id); setDeleteTyped(''); }}
                      className="min-h-11 md:min-h-0 text-xs text-red-600 underline"
                    >{deleting ? 'Cancel' : 'Delete'}</button>
                  )}
                </div>
              </div>
              {deleting && (
                <div className="flex flex-wrap items-center gap-2 text-xs pt-1">
                  <span className="text-red-500">
                    This permanently deletes their library and chat history. Projects they belong to stay; any they were the only Owner of become ownerless (recover them under Projects).
                  </span>
                  <input
                    type="text" value={deleteTyped}
                    onChange={(e) => setDeleteTyped(e.target.value)}
                    placeholder="type their email to confirm"
                    aria-label="Confirm email"
                    className={`min-h-11 md:min-h-0 px-1.5 py-0.5 text-xs rounded border ${theme.border} ${theme.bg} w-44`}
                  />
                  <button
                    onClick={() => confirmDelete(u)}
                    disabled={deleteTyped !== u.email}
                    className="min-h-11 md:min-h-0 text-red-500 underline disabled:opacity-40 disabled:no-underline"
                  >Confirm delete</button>
                </div>
              )}
            </details>
          );
        })}

        {users !== null && users.length < total && (
          <button
            onClick={showMore} disabled={loadingMore}
            className="min-h-11 md:min-h-0 self-start text-xs underline text-blue-500 flex items-center gap-1 disabled:opacity-60 disabled:no-underline"
          >
            {loadingMore ? (<><Loader2 size={12} className="animate-spin" /> Loading…</>) : 'Show more'}
          </button>
        )}
      </section>
  );
}

function Permissions({ user, self, patch }) {
  const [changes, setChanges] = useState([]);
  const [saving, setSaving] = useState(false);
  const held = cap => user.capabilities?.includes(cap) ?? false;
  const add = changes.filter(cap => !held(cap));
  const remove = changes.filter(held);

  async function confirm() {
    if (saving || !changes.length || (self && remove.includes('admin'))) return;
    if (add.includes('admin') && !window.confirm(`Grant full administrator access to ${user.email}? They will be able to change accounts, projects and global settings.`)) return;
    setSaving(true);
    try {
      // Send only explicit edits so a concurrent login can safely grant other roles.
      const body = {};
      if (add.length) body.add_capabilities = add;
      if (remove.length) body.remove_capabilities = remove;
      if (await patch(user.id, body)) setChanges([]);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div role="group" aria-label={`Permissions for ${user.email}`} className="flex flex-wrap items-center gap-2 text-xs">
      {CAPABILITIES.map(cap => (
        <ChoiceButton key={cap} selected={held(cap) !== changes.includes(cap)}
          disabled={saving || (self && cap === 'admin')}
          onClick={() => setChanges(changes.includes(cap) ? changes.filter(c => c !== cap) : [...changes, cap])}>
          {cap}
        </ChoiceButton>
      ))}
      {changes.length > 0 && <div className="w-full flex flex-wrap gap-3 items-center">
        <p role="status" className="wrap-anywhere">
          Pending for {user.email}. {add.length > 0 && `Grant ${add.join(', ')}. `}
          {remove.length > 0 && `Revoke ${remove.join(', ')}.`}
        </p>
        <button disabled={saving} onClick={() => setChanges([])} className="min-h-11 md:min-h-0 underline">Cancel</button>
        <button disabled={saving} onClick={confirm} className="min-h-11 md:min-h-0 rounded-lg bg-blue-700 px-3 py-2 text-white">Confirm permissions</button>
      </div>}
    </div>
  );
}
