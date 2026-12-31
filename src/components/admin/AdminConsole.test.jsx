import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react';
import { AdminConsole } from './AdminConsole';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = { bg: '', bgSecondary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const noContent = () => ({ ok: true, status: 204 });

const user = (over = {}) => ({
  id: 'u1', email: 'a@x.io', display_name: null, role: 'member', status: 'active',
  oidc_iss: 'https://kc', oidc_sub: 'sub-1', capabilities: [],
  inference_daily_token_budget: null, created_at: '2026-09-17T00:00:00Z',
  project_limit: null, username: null, first_name: null, last_name: null,
  ...over,
});

// The People list asks for a page: ?q=&status=&capability=&limit=&offset=. This answers it like the
// server does (substring on email/name, filters, paging) and reports the total in X-Total-Count.
function usersPage(all, path) {
  const params = new URL(path, 'http://x').searchParams;
  const q = (params.get('q') ?? '').toLowerCase();
  const rows = all.filter((u) =>
    (!q || [u.email, u.username, u.display_name].some((v) => v?.toLowerCase().includes(q)))
    && (!params.get('status') || u.status === params.get('status'))
    && (!params.get('capability') || u.capabilities.includes(params.get('capability'))));
  const offset = Number(params.get('offset') ?? 0);
  const limit = Number(params.get('limit') ?? 50);
  return { ...json(200, rows.slice(offset, offset + limit)), headers: { get: (h) => (h.toLowerCase() === 'x-total-count' ? String(rows.length) : null) } };
}

// Mounts the console with a mutable user list so PATCH/POST/DELETE handlers
// can mutate it and the reload reflects the change, like the real backend.
// enrollResponse(created) lets a test opt into the current
// { user, onboarding, temp_password? } POST contract; by default the mock
// returns the raw created-user row (the shape older/simpler tests assert on).
// extra(path, opts) answers routes of its own first (undefined = fall through).
// section is the tab opened after mounting (the console opens on Overview); null stays on Overview.
const chooseZone = async (zone) => {
  fireEvent.click(await screen.findByLabelText('Timezone'));
  fireEvent.click(screen.getByRole('option', { name: zone }));
};

function mount({ users, usage = [], deployment = { settings: { timezone: { value: 'UTC', source: 'default', env: 'TZ', fallback: 'UTC', fallback_source: 'default' } }, info: [] }, showToast = vi.fn(), currentUserId = 'me', enrollResponse, extra, section = 'People' } = {}) {
  apiFetch.mockImplementation(async (host, port, path, opts) => {
    const answered = extra?.(path, opts);   // a test's own routes (chat options, the assistant) win
    if (answered) return answered;
    if (path === '/v1/admin/users' && opts?.method === 'POST') {
      const body = JSON.parse(opts.body);
      if (users.some((u) => u.email === body.email)) return json(409, { detail: 'email already exists' });
      const created = user({ id: `u${users.length + 1}`, ...body, oidc_sub: null });
      users.push(created);
      return json(201, enrollResponse ? enrollResponse(created) : created);
    }
    if (path.startsWith('/v1/admin/users/') && opts?.method === 'PATCH') return json(200, {});
    if (path.startsWith('/v1/admin/users/') && opts?.method === 'DELETE') {
      const id = path.split('/').pop();
      const i = users.findIndex((u) => u.id === id);
      if (i >= 0) users.splice(i, 1);
      return noContent();
    }
    if (path.endsWith('/details')) return json(200, { memberships: [], activity: [], entries: 0, exclusive: 0 });
    if (path === '/v1/admin/users') return json(200, users);
    if (path.startsWith('/v1/admin/users?')) return usersPage(users, path);
    if (path.startsWith('/v1/admin/inference/usage')) return json(200, usage);
    if (path === '/v1/admin/settings/deployment') return json(200, deployment);
    if (path.startsWith('/v1/admin/projects')) return json(200, []);
    if (path === '/v1/admin/overview') return json(200, { checks: [] });
    return json(404, {});
  });
  render(
    <AdminConsole
      theme={theme} apiHost="" apiPort="" currentUserId={currentUserId}
      onBack={vi.fn()} showToast={showToast}
    />
  );
  if (section) openSection(section);
}

function openSection(name) { fireEvent.click(screen.getByRole('tab', { name })); }

const calls = (method) =>
  apiFetch.mock.calls.filter(([, , , opts]) => opts?.method === method);
const lastBody = (method) => JSON.parse(calls(method).at(-1)[3].body);

describe('AdminConsole — users', () => {
  // mount() is called inside each test and opens People (the console itself opens on Overview).
  it('sets a per-user project limit, empty meaning the default', async () => {
    mount({ users: [user()] });
    fireEvent.change(await screen.findByLabelText('Project limit for a@x.io'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set project limit for a@x.io' }));
    await waitFor(() => expect(calls('PATCH').length).toBe(1));
    expect(lastBody('PATCH')).toEqual({ project_limit: 5 });
    fireEvent.change(screen.getByLabelText('Project limit for a@x.io'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set project limit for a@x.io' }));
    await waitFor(() => expect(calls('PATCH').length).toBe(2));
    expect(lastBody('PATCH')).toEqual({ project_limit: null });
  });

  it('captions the budget and project-limit fields visibly, not only for screen readers', async () => {
    mount({ users: [user()] });
    await screen.findByLabelText('Project limit for a@x.io');
    fireEvent.click(screen.getByText('Manage'));
    expect(screen.getByText('tokens/day')).toBeVisible();
    expect(screen.getByText('projects')).toBeVisible();
  });

  it('enrolls with username, first and last name', async () => {
    mount({ users: [user()] });
    fireEvent.change(await screen.findByLabelText('Enroll email'), { target: { value: 'n@example.com' } });
    fireEvent.change(screen.getByLabelText('Enroll username'), { target: { value: 'newbie' } });
    fireEvent.change(screen.getByLabelText('Enroll first name'), { target: { value: 'New' } });
    fireEvent.change(screen.getByLabelText('Enroll last name'), { target: { value: 'Person' } });
    fireEvent.click(screen.getByRole('button', { name: 'Enroll' }));
    await waitFor(() => expect(calls('POST').length).toBe(1));
    expect(lastBody('POST')).toMatchObject({ email: 'n@example.com', username: 'newbie', first_name: 'New', last_name: 'Person' });
  });

  beforeEach(() => vi.clearAllMocks());

  // A realm imported before the docling role existed: Keycloak can't grant it.
  const roleMissing = () => json(409, { detail: { reason: 'kc_role_missing', role: 'docling' } });
  const ROLE_MISSING_MSG = 'Keycloak has no “docling” role yet. Create it in the Keycloak admin console (Realm roles → Create role, name: docling), then try again.';

  it('explains a failed Keycloak permission sync and keeps the change available for retry', async () => {
    const showToast = vi.fn();
    mount({
      users: [user({ capabilities: ['reader'] })], showToast,
      extra: (path, opts) => path.startsWith('/v1/admin/users/') && opts?.method === 'PATCH'
        ? json(502, { detail: { reason: 'kc_role_sync_failed' } }) : undefined,
    });
    const row = await screen.findByTestId('user-row-u1');
    fireEvent.click(within(row).getByRole('button', { name: 'chat' }));
    fireEvent.click(within(row).getByText('Confirm permissions'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(expect.stringContaining('Keycloak administration'), 8000));
    expect(within(row).getByText('Confirm permissions')).toBeTruthy();
  });

  it('says which Keycloak role to create when ticking a capability the realm lacks', async () => {
    const showToast = vi.fn();
    mount({
      users: [user({ capabilities: ['reader'] })], showToast,
      extra: (path, opts) => (path.startsWith('/v1/admin/users/') && opts?.method === 'PATCH' ? roleMissing() : undefined),
    });
    const row = await screen.findByTestId('user-row-u1');
    fireEvent.click(within(row).getByRole('button', { name: 'docling' }));
    expect(calls('PATCH')).toHaveLength(0);
    fireEvent.click(within(row).getByText('Confirm permissions'));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(ROLE_MISSING_MSG, 8000));
  });

  it('gives someone Talk with the talk tick', async () => {
    mount({ users: [user({ capabilities: ['reader', 'chat'] })] });
    const row = await screen.findByTestId('user-row-u1');
    fireEvent.click(within(row).getByRole('button', { name: 'talk' }));
    expect(calls('PATCH')).toHaveLength(0);
    fireEvent.click(within(row).getByText('Confirm permissions'));
    await waitFor(() => expect(calls('PATCH').length).toBe(1));
    expect(lastBody('PATCH')).toEqual({ add_capabilities: ['talk'] });
  });

  it('unticking sends only the one taken away, so roles the list hasn\'t seen stay', async () => {
    mount({ users: [user({ capabilities: ['reader', 'chat', 'talk'] })] });
    const row = await screen.findByTestId('user-row-u1');
    fireEvent.click(within(row).getByRole('button', { name: 'talk' }));
    expect(calls('PATCH')).toHaveLength(0);
    fireEvent.click(within(row).getByText('Confirm permissions'));
    await waitFor(() => expect(calls('PATCH').length).toBe(1));
    expect(lastBody('PATCH')).toEqual({ remove_capabilities: ['talk'] });
  });

  it('can enroll someone with Talk', async () => {
    mount({ users: [user()] });
    fireEvent.change(await screen.findByLabelText('Enroll email'), { target: { value: 'n@example.com' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'talk' })[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Enroll' }));
    await waitFor(() => expect(calls('POST').length).toBe(1));
    expect(lastBody('POST').capabilities).toEqual(['talk']);
  });

  it('says which Keycloak role to create when enrolling with a capability the realm lacks', async () => {
    mount({
      users: [user()],
      extra: (path, opts) => (path === '/v1/admin/users' && opts?.method === 'POST' ? roleMissing() : undefined),
    });
    fireEvent.change(await screen.findByLabelText('Enroll email'), { target: { value: 'n@example.com' } });
    const enrollCaps = screen.getAllByRole('button', { name: 'docling' })[0];
    fireEvent.click(enrollCaps);
    fireEvent.click(screen.getByRole('button', { name: 'Enroll' }));
    expect(await screen.findByText(ROLE_MISSING_MSG)).toBeInTheDocument();
    expect(screen.queryByText('That email is already taken.')).not.toBeInTheDocument();
  });

  it('renders rows and the awaiting-first-login badge for unlinked rows', async () => {
    mount({ users: [user(), user({ id: 'u2', email: 'b@x.io', oidc_sub: null, status: 'pending' })] });
    expect(await screen.findByText('a@x.io')).toBeInTheDocument();
    expect(screen.getByText('awaiting first login')).toBeInTheDocument();
    expect(screen.getByText(/member\/pending/)).toBeInTheDocument();
    expect(within(screen.getByTestId('user-row-u2')).getByText(/2026-09-17/)).toBeInTheDocument();
  });

  it('PATCHes status without the budget field when untouched (exclude_unset)', async () => {
    mount({ users: [user({ status: 'pending' })] });
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(await screen.findByRole('button', { name: /activate/i }));
    await waitFor(() => expect(calls('PATCH').length).toBeGreaterThan(0));
    expect(lastBody('PATCH')).toEqual({ status: 'active' });
  });

  it('sends 0 as unlimited and empty as an explicit null clear', async () => {
    mount({ users: [user()] });
    await screen.findByText('a@x.io');
    const input = screen.getByLabelText('Budget for a@x.io');
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.change(input, { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    expect(calls('PATCH')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(calls('PATCH').length).toBe(1));
    expect(lastBody('PATCH')).toEqual({ inference_daily_token_budget: 0 });
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Set' }));
    await waitFor(() => expect(calls('PATCH').length).toBe(2));
    expect(lastBody('PATCH')).toEqual({ inference_daily_token_budget: null });
  });

  it('hides Disable and Delete, and locks the admin capability, on the self row', async () => {
    mount({ users: [user({ id: 'me', role: 'admin', capabilities: ['admin', 'reader', 'chat'] })] });
    await screen.findByText('a@x.io');
    const row = screen.getByTestId('user-row-me');
    expect(within(row).queryByRole('button', { name: /disable/i })).toBeNull();
    expect(within(row).queryByRole('button', { name: /delete/i })).toBeNull();
    // Self-lockout guard: the admin button is checked (it reflects the
    // real capability) but disabled, so the admin can't strip their own
    // admin access from this row. reader/chat stay editable.
    const adminBox = within(row).getByRole('button', { name: 'admin' });
    expect(adminBox).toHaveAttribute('aria-pressed', 'true');
    expect(adminBox).toBeDisabled();
    expect(within(row).getByRole('button', { name: 'reader' })).toBeEnabled();
    fireEvent.click(adminBox);
    expect(calls('PATCH').length).toBe(0);
  });

  it('discards pending grants and revocations, and lets an admin cancel disabling access', async () => {
    mount({ users: [user({ id: 'u2', capabilities: ['reader'], status: 'active' })] });
    const row = within(await screen.findByTestId('user-row-u2'));
    fireEvent.click(row.getByRole('button', { name: 'admin' }));
    fireEvent.click(row.getByRole('button', { name: 'reader' }));
    expect(row.getByRole('status')).toHaveTextContent('Grant admin. Revoke reader.');
    fireEvent.click(row.getByText('Cancel'));
    expect(row.getByRole('button', { name: 'admin' })).toHaveAttribute('aria-pressed', 'false');
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false);
    fireEvent.click(row.getByText('Disable'));
    expect(calls('PATCH')).toHaveLength(0);
  });

  it('PATCHes capabilities when permission changes are confirmed', async () => {
    const users = [user({ id: 'u2', email: 'b@x.io', capabilities: ['reader'] })];
    mount({ users });
    await screen.findByText('b@x.io');
    const row = screen.getByTestId('user-row-u2');
    fireEvent.click(within(row).getByRole('button', { name: 'chat' }));
    expect(calls('PATCH')).toHaveLength(0);
    fireEvent.click(within(row).getByText('Confirm permissions'));
    await waitFor(() => expect(calls('PATCH').length).toBe(1));
    expect(calls('PATCH')[0][2]).toBe('/v1/admin/users/u2');
    expect(lastBody('PATCH')).toEqual({ add_capabilities: ['chat'] });
  });

  it('offers the docling capability on a person and when enrolling', async () => {
    const users = [user({ id: 'u2', email: 'b@x.io', capabilities: ['reader'] })];
    mount({ users });
    await screen.findByText('b@x.io');
    const row = screen.getByTestId('user-row-u2');
    fireEvent.click(within(row).getByRole('button', { name: 'docling' }));
    expect(calls('PATCH')).toHaveLength(0);
    fireEvent.click(within(row).getByText('Confirm permissions'));
    await waitFor(() => expect(calls('PATCH').length).toBe(1));
    expect(lastBody('PATCH')).toEqual({ add_capabilities: ['docling'] });
    const form = screen.getByLabelText(/enroll email/i).closest('form');
    expect(within(form).getByRole('button', { name: 'docling' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('includes selected capabilities in the enroll POST body', async () => {
    mount({ users: [user({ id: 'me', role: 'admin' })] });
    await screen.findByText('a@x.io');
    const form = screen.getByLabelText(/enroll email/i).closest('form');
    fireEvent.change(screen.getByLabelText(/enroll email/i), { target: { value: 'new3@x.io' } });
    fireEvent.click(within(form).getByRole('button', { name: 'reader' }));
    fireEvent.click(within(form).getByRole('button', { name: 'chat' }));
    fireEvent.click(screen.getByRole('button', { name: /^enroll$/i }));
    await waitFor(() => expect(calls('POST').length).toBe(1));
    expect(lastBody('POST').capabilities).toEqual(expect.arrayContaining(['reader', 'chat']));
  });

  it('shows the temp password once after enroll', async () => {
    mount({
      users: [user({ id: 'me', role: 'admin' })],
      enrollResponse: (created) => ({ user: created, onboarding: 'temp_password', temp_password: 'abc' }),
    });
    await screen.findByText('a@x.io');
    fireEvent.change(screen.getByLabelText(/enroll email/i), { target: { value: 'new@x.io' } });
    fireEvent.click(screen.getByRole('button', { name: /^enroll$/i }));
    await waitFor(() => expect(calls('POST').length).toBe(1));
    expect(await screen.findByText(/abc/)).toBeInTheDocument();
    expect(screen.getByText(/share this once/i)).toBeInTheDocument();
  });

  it('shows an invite-emailed note, not a password, when onboarding is email', async () => {
    mount({
      users: [user({ id: 'me', role: 'admin' })],
      enrollResponse: (created) => ({ user: created, onboarding: 'email' }),
    });
    await screen.findByText('a@x.io');
    fireEvent.change(screen.getByLabelText(/enroll email/i), { target: { value: 'new2@x.io' } });
    fireEvent.click(screen.getByRole('button', { name: /^enroll$/i }));
    await waitFor(() => expect(calls('POST').length).toBe(1));
    expect(await screen.findByText(/invite emailed/i)).toBeInTheDocument();
    expect(screen.queryByText(/temp password/i)).toBeNull();
  });

  it('delete confirm requires the typed email, then DELETEs and toasts', async () => {
    const showToast = vi.fn();
    const users = [user({ id: 'me', role: 'admin' }), user({ id: 'u2', email: 'b@x.io', oidc_sub: null })];
    mount({ users, showToast });
    await screen.findByText('b@x.io');
    const row = screen.getByTestId('user-row-u2');
    fireEvent.click(within(row).getByRole('button', { name: /delete/i }));
    const confirm = within(row).getByRole('button', { name: /confirm delete/i });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(row).getByLabelText(/confirm email/i), { target: { value: 'wrong@x.io' } });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(row).getByLabelText(/confirm email/i), { target: { value: 'b@x.io' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(calls('DELETE').length).toBe(1));
    expect(calls('DELETE')[0][2]).toBe('/v1/admin/users/u2');
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(
      expect.stringContaining('library and chat history'), expect.anything()
    ));
    const deleted = showToast.mock.calls.filter(([m]) => m.includes('library and chat history were removed'));
    expect(deleted).toHaveLength(1);
  });

  it('states what deleting a user does to their projects, and reloads the Projects section afterwards', async () => {
    const users = [user({ id: 'me', role: 'admin' }), user({ id: 'u2', email: 'b@x.io', oidc_sub: null })];
    mount({ users });
    await screen.findByText('b@x.io');
    const projectGets = () => apiFetch.mock.calls.filter(([, , path]) => path.startsWith('/v1/admin/projects')).length;
    expect(projectGets()).toBe(0);
    const row = screen.getByTestId('user-row-u2');
    fireEvent.click(within(row).getByRole('button', { name: /delete/i }));
    expect(within(row).getByText(/permanently deletes their library and chat history\. Projects they belong to stay; any they were the only Owner of become ownerless \(recover them under Projects\)\./)).toBeTruthy();
    fireEvent.change(within(row).getByLabelText(/confirm email/i), { target: { value: 'b@x.io' } });
    fireEvent.click(within(row).getByRole('button', { name: /confirm delete/i }));
    await waitFor(() => expect(calls('DELETE').length).toBe(1));
    openSection('Projects');
    await waitFor(() => expect(projectGets()).toBe(1));
  });

  it('shows one section at a time', async () => {
    mount({ users: [user()] });
    await screen.findByText('a@x.io');
    expect(screen.queryByRole('region', { name: 'Inference usage' })).toBeNull();
    openSection('Usage');
    expect(await screen.findByRole('region', { name: 'Inference usage' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Users' })).toBeNull();
  });

  it('enrolls a pre-provisioned user and shows the claim instruction', async () => {
    const users = [user({ id: 'me', role: 'admin' })];
    mount({ users });
    await screen.findByText('a@x.io');
    fireEvent.change(screen.getByLabelText(/enroll email/i), { target: { value: 'new@x.io' } });
    fireEvent.click(screen.getByRole('button', { name: /^enroll$/i }));
    await waitFor(() => expect(calls('POST').length).toBe(1));
    expect(lastBody('POST')).toEqual({ email: 'new@x.io' });
    expect(await screen.findByText(/have the user log in with this exact verified email/i)).toBeInTheDocument();
    expect(await screen.findByText('awaiting first login')).toBeInTheDocument();
  });

  it('renders the duplicate-email 409 inline', async () => {
    const users = [user({ id: 'me', role: 'admin', email: 'me@x.io' })];
    mount({ users });
    await screen.findByText('me@x.io');
    fireEvent.change(screen.getByLabelText(/enroll email/i), { target: { value: 'me@x.io' } });
    fireEvent.click(screen.getByRole('button', { name: /^enroll$/i }));
    expect(await screen.findByText(/already taken/i)).toBeInTheDocument();
  });
});

describe('AdminConsole — overview', () => {
  beforeEach(() => vi.clearAllMocks());

  it('opens on Overview, and an Open link switches section', async () => {
    mount({
      users: [user()], section: null,
      extra: (path) => path === '/v1/admin/overview' ? json(200, { checks: [
        { id: 'docling', state: 'error', title: 'Docling', summary: 'Docling is not installed.', section: 'documents' },
      ] }) : undefined,
    });
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(await screen.findByRole('button', { name: 'Open Documents' }));
    expect(screen.getByRole('tab', { name: 'Documents' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'false');
  });
});

describe('AdminConsole — models', () => {
  beforeEach(() => vi.clearAllMocks());

  it('has a Models tab after Projects (and Phone lines, and Calls) and before Documents', () => {
    mount({ users: [user()], section: null });
    const names = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(names.indexOf('Calls')).toBe(names.indexOf('Phone lines') + 1);
    expect(names.indexOf('Models')).toBe(names.indexOf('Calls') + 1);
    expect(names.indexOf('Phone lines')).toBe(names.indexOf('Projects') + 1);
    expect(names.indexOf('Documents')).toBe(names.indexOf('Models') + 1);
  });

  it("the Overview's Open models button opens the Models tab", async () => {
    mount({
      users: [user()], section: null,
      extra: (path) => path === '/v1/admin/overview' ? json(200, { checks: [
        { id: 'providers', state: 'ok', title: 'Providers', summary: 'One provider.', section: 'models' },
      ] }) : undefined,
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Open Models' }));
    expect(screen.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByRole('region', { name: 'Models' })).toBeTruthy();
  });

  it('asks before leaving Models with an unsaved change', async () => {
    const view = { settings: {
      reader: { value: 'chat', source: 'default', env: 'READER_MODEL', fallback: 'chat', fallback_source: 'default' },
      context_size: { value: null, source: 'default', env: 'INFERENCE_LOCAL_NUM_CTX', fallback: null, fallback_source: 'default' },
      context_sizes: { value: {}, source: 'default', env: null, fallback: {}, fallback_source: 'default' },
      context_windows: { value: {}, source: 'default', env: null, fallback: {}, fallback_source: 'default' },
      provider_locality: { value: {}, source: 'default', env: null, fallback: {}, fallback_source: 'default' },
      chat_models: { value: [], source: 'default', env: null, fallback: [], fallback_source: 'default' },
    }, info: [] };
    mount({
      users: [user()], section: 'Models',
      extra: (path) => path === '/v1/admin/settings/models' ? json(200, view)
        : path === '/v1/admin/models' ? json(200, { providers: [], models: [], limits: { num_ctx_max: null } }) : undefined,
    });
    fireEvent.change(await screen.findByLabelText('Context size for local Ollama models'), { target: { value: '8192' } });
    openSection('People');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Models.');
    expect(screen.getByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('AdminConsole — phone lines', () => {
  beforeEach(() => vi.clearAllMocks());

  const phoneRoutes = (path) => {
    if (path === '/v1/admin/phone/lines') return json(200, []);
    if (path === '/v1/admin/phone/status') return json(200, { listening: false, pbx_address: null, allow: [], active: 0 });
    if (path === '/v1/admin/phone/voices') return json(200, { engines: [{ engine: 'kokoro', label: 'Kokoro', voices: ['af_heart'] }] });
    return undefined;
  };

  it('has a Phone lines section after Projects, and a new line with a name holds the console\'s unsaved-changes prompt', async () => {
    mount({ users: [user()], section: null, extra: phoneRoutes });
    const tabs = screen.getAllByRole('tab').map((t) => t.textContent);
    expect(tabs.indexOf('Phone lines')).toBe(tabs.indexOf('Projects') + 1);
    openSection('Phone lines');
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Spa' } });
    openSection('People');
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Phone lines.');
  });

  it('drops the unsaved-changes prompt once a save that was still running lands', async () => {
    // The real server renders the line's clips before it answers, which takes seconds on a CPU: a click
    // away meanwhile asks (the new line isn't saved yet), and the question has to go once it is.
    let answer;
    const created = new Promise((resolve) => { answer = resolve; });
    const made = {
      id: 'line-new', name: 'Front desk', enabled: false, profile: null, project: null, model: 'ollama:gemma4:e4b',
      voice: { engine: 'kokoro', voice: 'af_heart', accent: null }, language: 'en',
      greeting: "Hello, you've reached Front desk. I'm an automated assistant. How can I help?",
      maxCallS: 600, maxCalls: 2, dailyTokens: null, callsToday: 0, lastCallAt: null, transcripts: 0, extension: '810',
      access: 'anyone', projectAccess: null, attachedBy: null, attachedAt: null, managers: [], closedReason: 'off', snippet: null,
    };
    mount({ users: [user()], section: null, extra: (path, opts) => {
      if (path === '/v1/admin/phone/lines' && opts?.method === 'POST') return created;
      if (path === '/v1/inference/models') return json(200, { models: [{ id: 'ollama:gemma4:e4b', name: 'gemma4:e4b', local: true }] });
      return phoneRoutes(path);
    } });
    openSection('Phone lines');
    fireEvent.click(await screen.findByRole('button', { name: 'New line' }));
    fireEvent.change(await screen.findByLabelText('Name'), { target: { value: 'Front desk' } });
    fireEvent.change(screen.getByLabelText('Extension'), { target: { value: '810' } });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save line' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Save line' }));
    openSection('People');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Phone lines.');

    await act(async () => { answer(json(201, made)); });
    expect(await screen.findByRole('heading', { name: 'Edit line' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Save line' })).toBeDisabled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    // the question went without moving: the admin is still on the line they saved, and a click away now just goes
    expect(screen.getByRole('tab', { name: 'Phone lines' })).toHaveAttribute('aria-selected', 'true');
    openSection('People');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'People' })).toHaveAttribute('aria-selected', 'true');
  });

  it('has a Calls section that lists every line\'s calls', async () => {
    const calls = [{ id: 'c1', lineId: 'l1', lineName: 'Front desk', startedAt: '2026-11-21T14:02:00Z', endedAt: '2026-11-21T14:04:31Z',
      lengthS: 151, endReason: 'caller', turns: 2, slowestFirstSoundS: 2.9, transcript: true, inProgress: false }];
    mount({ users: [user()], section: null, extra: (path) => (path.startsWith('/v1/admin/phone/calls?')
      ? json(200, { calls, next: null }) : phoneRoutes(path)) });
    openSection('Calls');
    expect(await screen.findByText('Front desk')).toBeInTheDocument();
    expect(screen.getByText('Timings appear when the call ends.')).toBeInTheDocument();
  });
});

describe('AdminConsole — documents', () => {
  beforeEach(() => vi.clearAllMocks());

  const rule = (env, value) => ({ value, source: 'default', env, fallback: value, fallback_source: 'default' });
  const documents = { settings: {
    convert_by: rule('DOCLING_CONVERT_BY', 'readers'),
    presets: rule('DOCLING_PRESETS', ['fast', 'standard', 'accurate']),
    ocr: rule('DOCLING_ALLOW_OCR', true),
    picture_description: rule('DOCLING_ALLOW_PICTURE_DESCRIPTION', true),
    max_pages: rule('DOCLING_MAX_PAGES', 0),
  }, info: [] };

  it('asks before leaving Documents with an unsaved limit', async () => {
    mount({ users: [user()], section: null, extra: (path) => (path === '/v1/admin/settings/documents' ? json(200, documents) : undefined) });
    openSection('Documents');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Allow OCR' }));
    openSection('People');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Documents.');
    expect(screen.getByRole('tab', { name: 'Documents' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('AdminConsole — usage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says days are counted in the deployment timezone', async () => {
    mount({ users: [user()], usage: [{ email: 'a@x.io', user_id: 'u1', day: '2026-09-17', prompt_tokens: 1, eval_tokens: 1, requests: 1, tokens: 2 }] });
    openSection('Usage');
    fireEvent.click(await screen.findByRole('button', { name: 'By day' }));
    expect(await screen.findByRole('columnheader', { name: 'Day' })).toBeInTheDocument();
    expect(screen.getByText("Each day is counted in the deployment's timezone. Changing it doesn't move days already counted.")).toBeInTheDocument();
  });

  it('renders ISO day rows as-is', async () => {
    mount({
      users: [user()],
      usage: [{ email: 'a@x.io', user_id: 'u1', day: '2026-09-17', prompt_tokens: 10, eval_tokens: 5, requests: 2, tokens: 15 }],
    });
    openSection('Usage');
    fireEvent.click(await screen.findByRole('button', { name: 'By day' }));
    expect(await screen.findByText('2026-09-17')).toBeInTheDocument();
    expect(screen.getByText('15')).toBeInTheDocument();
  });

  it('shows the empty state and re-fetches when the days selector changes', async () => {
    mount({ users: [user()], usage: [] });
    openSection('Usage');
    expect(await screen.findByText('No usage recorded yet.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/usage days/i), { target: { value: '30' } });
    await waitFor(() =>
      expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/admin/inference/usage?days=30&group=model')
    );
  });
});

describe('AdminConsole — deployment', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists the providers from the server settings, never a key', async () => {
    mount({
      users: [user()],
      deployment: {
        settings: { timezone: { value: 'UTC', source: 'default', env: 'TZ', fallback: 'UTC', fallback_source: 'default' } },
        info: [
          { id: 'provider:cloud', label: 'Provider cloud', value: 'openai · https://llm.example.com/v1', env: 'INFERENCE_CLOUD_URL', source: 'env' },
          { id: 'provider_key:cloud', label: 'Provider cloud key', value: 'set', env: 'INFERENCE_CLOUD_API_KEY', source: 'env' },
        ],
      },
    });
    openSection('Deployment');
    expect(await screen.findByText('openai · https://llm.example.com/v1')).toBeInTheDocument();
    expect(screen.getByText('set')).toBeInTheDocument();
    expect(apiFetch).not.toHaveBeenCalledWith('', '', '/v1/admin/inference/config');
  });

  it('asks before leaving Deployment with an unsaved zone', async () => {
    mount({ users: [user()], section: null });
    openSection('Deployment');
    await chooseZone('Asia/Colombo');
    openSection('People');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Deployment.');
    expect(screen.getByRole('tab', { name: 'Deployment' })).toHaveAttribute('aria-selected', 'true');
  });

  it("shows a person's created date in the deployment zone", async () => {
    mount({
      users: [user({ created_at: '2026-09-17T20:00:00Z' })],
      deployment: { settings: { timezone: { value: 'Asia/Colombo', source: 'admin', env: 'TZ', fallback: 'UTC', fallback_source: 'default' } }, info: [] },
    });
    expect(await screen.findByText(/2026-09-18/)).toBeInTheDocument();
  });

  it('uses a zone saved in Deployment for the dates in People', async () => {
    const saved = { settings: { timezone: { value: 'Asia/Colombo', source: 'admin', env: 'TZ', fallback: 'UTC', fallback_source: 'default' } }, info: [] };
    mount({
      users: [user({ created_at: '2026-09-17T20:00:00Z' })],
      extra: (path, opts) => (path === '/v1/admin/settings/deployment' && opts?.method === 'PUT' ? json(200, saved) : undefined),
      section: null,
    });
    openSection('Deployment');
    await chooseZone('Asia/Colombo');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByLabelText('Timezone')).toHaveValue('Asia/Colombo'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled());
    await act(async () => {});   // the section's "no unsaved changes" reaches the console in an effect, a tick after the button disables
    openSection('People');
    expect(await screen.findByText(/2026-09-18/)).toBeInTheDocument();
  });

  it('counts People dates in UTC when the zone cannot be loaded', async () => {
    mount({
      users: [user({ created_at: '2026-09-17T20:00:00Z' })],
      extra: (path) => (path === '/v1/admin/settings/deployment' ? json(500, {}) : undefined),
    });
    expect(await screen.findByText(/2026-09-17/)).toBeInTheDocument();
  });
});

describe('AdminConsole — assistant profile', () => {
  beforeEach(() => vi.clearAllMocks());

  it('has an Assistant section (v2.4 Task A2)', async () => {
    mount({ users: [user()] });
    openSection('Chat');
    expect(await screen.findByRole('region', { name: 'Assistant' })).toBeTruthy();
  });
});

describe('AdminConsole — unsaved drafts in Chat and Defaults', () => {
  beforeEach(() => vi.clearAllMocks());

  const assistant = { houseRules: { text: '', maxChars: 2000, warnings: [] }, profiles: [],
    file: { configured: false, inUse: false, text: '' }, maxChars: 8000, nameMaxChars: 60, descriptionMaxChars: 200,
    placeholders: ['date', 'app', 'profile'] };
  const BUILT_IN = { chatAutoTts: false, chatTtsMode: 'after-complete', think: 'off', selectedVoice: 'af_heart', playbackSpeed: 1 };
  const defaultsView = { values: { ...BUILT_IN }, builtIn: BUILT_IN, overridden: [], epochs: {},
    choices: { chatTtsMode: ['streaming', 'after-complete'], think: ['off', 'on', 'low', 'medium', 'high'] } };
  const routes = (path) => {
    if (path === '/v1/admin/assistant/profiles') return json(200, assistant);
    if (path === '/v1/admin/chat-options') return json(200, { web_search: 'ask', source: 'default', searxng: true });
    if (path === '/v1/admin/defaults') return json(200, defaultsView);
    return undefined;
  };

  it('asks before a tab switch drops unsaved house rules', async () => {
    mount({ users: [user()], section: null, extra: routes });
    openSection('Chat');
    fireEvent.change(await screen.findByLabelText('House rules'), { target: { value: 'Be kind.' } });
    openSection('Overview');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Chat.');
    expect(screen.getByRole('tab', { name: 'Chat' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard changes' }));
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });

  it('does not ask when the house rules are untouched or back to what is saved', async () => {
    mount({ users: [user()], section: null, extra: routes });
    openSection('Chat');
    const box = await screen.findByLabelText('House rules');
    fireEvent.change(box, { target: { value: 'x' } });
    fireEvent.change(box, { target: { value: '' } });
    await act(async () => {});
    openSection('Overview');
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('aria-selected', 'true');
  });

  it('asks before a tab switch drops an unsaved Defaults change', async () => {
    mount({ users: [user()], section: null, extra: routes });
    openSection('Defaults for users');
    fireEvent.click(await screen.findByRole('checkbox', { name: /read replies aloud/i }));
    openSection('Overview');
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Defaults for users.');
    expect(screen.getByRole('tab', { name: 'Defaults for users' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('AdminConsole — leaving through the app header', () => {
  beforeEach(() => vi.clearAllMocks());

  const deployment = { settings: { timezone: { value: 'UTC', source: 'default', env: 'TZ', fallback: 'UTC', fallback_source: 'default' } }, info: [] };
  // The app hands the console a ref; the header's view buttons and Log out call leaveRef.current(run).
  function mountWithLeaveRef() {
    const leaveRef = { current: null };
    apiFetch.mockImplementation(async (host, port, path) => {
      if (path === '/v1/admin/settings/deployment') return json(200, deployment);
      if (path === '/v1/admin/overview') return json(200, { checks: [] });
      return json(404, {});
    });
    render(<AdminConsole theme={theme} apiHost="" apiPort="" currentUserId="me" onBack={vi.fn()} leaveRef={leaveRef} showToast={vi.fn()} />);
    return leaveRef;
  }
  const dirtyDeployment = async () => {
    openSection('Deployment');
    await chooseZone('Asia/Colombo');
  };

  it('runs a header exit straight away when nothing is unsaved', async () => {
    const leaveRef = mountWithLeaveRef();
    const run = vi.fn();
    act(() => leaveRef.current(run));
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('asks first when a header exit (a view button or Log out) would drop an unsaved change', async () => {
    const leaveRef = mountWithLeaveRef();
    await dirtyDeployment();
    const run = vi.fn();
    act(() => leaveRef.current(run));
    expect(run).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Deployment.');
  });

  it('Keep editing stays; Discard changes then runs the exit', async () => {
    const leaveRef = mountWithLeaveRef();
    await dirtyDeployment();
    const run = vi.fn();
    act(() => leaveRef.current(run));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Keep editing' }));
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByLabelText('Timezone')).toHaveValue('Asia/Colombo');   // the draft is still there
    act(() => leaveRef.current(run));
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Discard changes' }));
    expect(run).toHaveBeenCalledTimes(1);
  });
});

describe('AdminConsole — chat options', () => {
  beforeEach(() => vi.clearAllMocks());

  const library = { houseRules: { text: '', maxChars: 2000, warnings: [] },
    profiles: [{ id: 'p1', name: 'Plain', description: '', text: 'Be brief.', enabled: true, isDefault: true, chats: 0,
      warnings: [], combinedChars: 9 }],
    file: { configured: false, inUse: false, text: '' }, maxChars: 8000, nameMaxChars: 60, descriptionMaxChars: 200,
    placeholders: ['date', 'app', 'profile'] };

  it('has a Chat options section after the Assistant section', async () => {
    mount({ users: [user()] });
    openSection('Chat');
    const assistant = await screen.findByRole('region', { name: 'Assistant' });
    const options = await screen.findByRole('region', { name: 'Chat options' });
    expect(assistant.compareDocumentPosition(options) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('a saved web search mode refreshes what the model receives', async () => {
    let mode = { web_search: 'ask', source: 'default', searxng: true };
    mount({
      users: [user()],
      extra: (path, opts) => {
        if (path === '/v1/admin/chat-options' && opts?.method === 'PUT') {
          mode = { ...mode, web_search: JSON.parse(opts.body).web_search, source: 'admin' };
          return json(200, mode);
        }
        if (path === '/v1/admin/chat-options') return json(200, mode);
        if (path === '/v1/admin/assistant/profiles') return json(200, library);
        if (path === '/v1/admin/assistant/preview') {
          return json(200, { preview: mode.web_search === 'auto' ? 'Rules: web_search, read_web_pages.' : 'Rules: offer_web_search.',
            warnings: [], combinedChars: 9 });
        }
        return undefined;
      },
    });
    openSection('Chat');
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Plain' }));
    fireEvent.click(await screen.findByText('What the model receives'));
    expect(await screen.findByText('Rules: offer_web_search.')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('radio', { name: 'Search without asking' }));
    expect(await screen.findByText('Rules: web_search, read_web_pages.')).toBeInTheDocument();
    expect(screen.queryByText('Rules: offer_web_search.')).toBeNull();
  });
});

describe('AdminConsole — searching people', () => {
  beforeEach(() => vi.clearAllMocks());
  afterEach(() => vi.useRealTimers());

  const usersCalls = () =>
    apiFetch.mock.calls.filter(([, , path, opts]) => path.startsWith('/v1/admin/users?') && !opts?.method).map(([, , path]) => new URL(path, 'http://x').searchParams);
  const many = (n) => Array.from({ length: n }, (_, i) => user({ id: `m${i}`, email: `member${String(i).padStart(3, '0')}@x.io` }));
  // Fake timers only around the typing: RTL's waitFor polls with timers and would hang under them.
  const typeAndWait = async (label, value, ms = 300) => {
    vi.useFakeTimers();
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    vi.useRealTimers();
  };

  it('loads the first page of 50 and says how many exist', async () => {
    mount({ users: many(120) });
    expect(await screen.findByText('Showing 50 of 120')).toBeInTheDocument();
    const first = usersCalls()[0];
    expect(first.get('limit')).toBe('50');
    expect(first.get('offset')).toBe('0');
    expect(first.has('q')).toBe(false);
    expect(screen.getByPlaceholderText('Name, email or username')).toBe(screen.getByLabelText('Search people'));
  });

  it('typing sends one request with q, 300 ms after typing stops', async () => {
    mount({ users: [user({ email: 'ada@x.io' }), user({ id: 'u2', email: 'bob@x.io' })] });
    await screen.findByText('ada@x.io');
    const before = usersCalls().length;
    vi.useFakeTimers();
    for (const v of ['b', 'bo', 'bob']) {
      fireEvent.change(screen.getByLabelText('Search people'), { target: { value: v } });
      await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    }
    expect(usersCalls().length).toBe(before);                     // still typing: nothing sent
    await act(async () => { await vi.advanceTimersByTimeAsync(250); });
    vi.useRealTimers();
    await waitFor(() => expect(usersCalls().length).toBe(before + 1));
    expect(usersCalls().at(-1).get('q')).toBe('bob');
    expect(await screen.findByText('Showing 1 of 1')).toBeInTheDocument();
    expect(screen.queryByText('ada@x.io')).toBeNull();
  });

  it('the status and capability selects search at once and combine', async () => {
    mount({ users: [
      user({ id: 'u1', email: 'a@x.io', status: 'active', capabilities: ['reader'] }),
      user({ id: 'u2', email: 'b@x.io', status: 'pending', capabilities: ['reader'] }),
      user({ id: 'u3', email: 'c@x.io', status: 'pending', capabilities: ['chat'] }),
    ] });
    await screen.findByText('Showing 3 of 3');
    fireEvent.change(screen.getByLabelText('Status'), { target: { value: 'pending' } });
    await screen.findByText('Showing 2 of 2');
    expect(usersCalls().at(-1).get('status')).toBe('pending');
    fireEvent.change(screen.getByLabelText('Capability'), { target: { value: 'reader' } });
    await screen.findByText('Showing 1 of 1');
    expect(usersCalls().at(-1).get('capability')).toBe('reader');
    expect(usersCalls().at(-1).get('status')).toBe('pending');
    expect(screen.getByText('b@x.io')).toBeInTheDocument();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(
      expect.arrayContaining(['All', 'Active', 'Pending', 'Disabled', 'Any', 'reader', 'chat', 'admin', 'docling']));
  });

  it('Show more appends the next 50 and goes away when everything is loaded', async () => {
    mount({ users: many(120) });
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Showing 100 of 120')).toBeInTheDocument();
    expect(usersCalls().at(-1).get('offset')).toBe('50');
    expect(screen.getByText('member000@x.io')).toBeInTheDocument();   // the first page is still there
    expect(screen.getByText('member099@x.io')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show more' }));
    expect(await screen.findByText('Showing 120 of 120')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull();
  });

  it('says "No one matches." for an empty result', async () => {
    mount({ users: [user()] });
    await screen.findByText('a@x.io');
    await typeAndWait('Search people', 'zzz');
    expect(await screen.findByText('No one matches.')).toBeInTheDocument();
    expect(screen.getByText('Showing 0 of 0')).toBeInTheDocument();
  });

  it('a late answer to an older search does not overwrite the newest one', async () => {
    const pending = {};
    mount({
      users: [user({ email: 'ada@x.io' }), user({ id: 'u2', email: 'bob@x.io' })],
      extra: (path) => {
        const q = path.startsWith('/v1/admin/users?') && new URL(path, 'http://x').searchParams.get('q');
        if (!q) return undefined;
        return new Promise((resolve) => { pending[q] = resolve; });
      },
    });
    await screen.findByText('ada@x.io');
    await typeAndWait('Search people', 'ad');
    await typeAndWait('Search people', 'bo');
    await waitFor(() => expect(Object.keys(pending).sort()).toEqual(['ad', 'bo']));
    await act(async () => { pending.bo(json(200, [user({ id: 'u2', email: 'bob@x.io' })])); });
    expect(await screen.findByText('bob@x.io')).toBeInTheDocument();
    await act(async () => { pending.ad(json(200, [user({ email: 'ada@x.io' })])); });   // the older one, arriving late
    expect(screen.getByText('bob@x.io')).toBeInTheDocument();
    expect(screen.queryByText('ada@x.io')).toBeNull();
  });

  it('reloads with the same search after an edit', async () => {
    mount({ users: [user({ email: 'ada@x.io' }), user({ id: 'u2', email: 'bob@x.io', status: 'pending' })] });
    await screen.findByText('Showing 2 of 2');
    await typeAndWait('Search people', 'bob');
    await screen.findByText('Showing 1 of 1');
    const before = usersCalls().length;
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(screen.getByRole('button', { name: 'Activate' }));
    await waitFor(() => expect(usersCalls().length).toBe(before + 1));
    expect(usersCalls().at(-1).get('q')).toBe('bob');
  });

  it('a reload after an edit keeps the pages already loaded', async () => {
    mount({ users: many(120) });
    fireEvent.click(await screen.findByRole('button', { name: 'Show more' }));
    await screen.findByText('Showing 100 of 120');
    vi.spyOn(window, "confirm").mockReturnValueOnce(true);
    fireEvent.click(screen.getAllByRole('button', { name: 'Disable' })[0]);
    await waitFor(() => expect(usersCalls().at(-1).get('limit')).toBe('100'));
    expect(usersCalls().at(-1).get('offset')).toBe('0');
    expect(await screen.findByText('Showing 100 of 120')).toBeInTheDocument();
  });
});

describe('AdminConsole — opened at a section from a notification', () => {
  // mount() sets up the server's answers and renders a plain console; this swaps it for one with the props under test.
  const cleanupAndRender = (el) => { cleanup(); return render(el); };
  const console_ = (props) => (
    <AdminConsole theme={theme} apiHost="" apiPort="" currentUserId="me" onBack={vi.fn()} showToast={vi.fn()} {...props} />
  );

  it('opens the asked-for section and says so', async () => {
    mount({ users: [user()], section: null });
    const onSectionOpened = vi.fn();
    cleanupAndRender(console_({ openSection: { id: 'models', n: 1 }, onSectionOpened }));
    expect(await screen.findByRole('tab', { name: 'Models' })).toHaveAttribute('aria-selected', 'true');
    expect(onSectionOpened).toHaveBeenCalledTimes(1);
  });

  it('asking the console for a section with unsaved changes shows the prompt first', async () => {
    mount({ users: [user()], section: null });
    const view = cleanupAndRender(console_({}));
    fireEvent.click(screen.getByRole('tab', { name: 'Deployment' }));
    await chooseZone('Asia/Colombo');
    view.rerender(console_({ openSection: { id: 'people', n: 1 }, onSectionOpened: vi.fn() }));
    expect(screen.getByRole('alertdialog')).toHaveTextContent('You have unsaved changes in Deployment.');
    expect(screen.getByRole('tab', { name: 'Deployment' })).toHaveAttribute('aria-selected', 'true');
  });
});
