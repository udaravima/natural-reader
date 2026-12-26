import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import ProjectPage from './ProjectPage';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });
const can = (over = {}) => ({ edit: false, manage_members: false, manage_owners: false, file_docs: true,
  remove_docs: false, delete: false, leave: true, ...over });
const proj = (over = {}) => ({ id: 'p1', name: 'Q3 Audit', description: 'Evidence', my_role: 'contributor',
  member_count: 2, doc_count: 0, created_by: null, can: can(), ...over });

function mount(routes, extra = {}) {
  apiFetch.mockImplementation(async (h, p, path, opts = {}) => {
    const key = `${opts.method || 'GET'} ${path}`;
    const hit = routes[key];
    if (hit) return typeof hit === 'function' ? hit(opts) : hit;
    if (path.startsWith('/v1/docs')) return json(200, []);
    return json(404, {});
  });
  const props = { theme, apiHost: '', apiPort: '', projectId: 'p1', currentUserId: 'me',
    showToast: vi.fn(), onBack: vi.fn(), onChanged: vi.fn(), onOpenDoc: vi.fn(), ...extra };
  render(<ProjectPage {...props} />);
  return props;
}

// mount() for one project; also hands back the render's unmount, for tests that mount several in a row.
function render_(project, extra) {
  apiFetch.mockImplementation(async (h, p, path) => {
    if (path === '/v1/projects/p1') return json(200, project);
    if (path.startsWith('/v1/docs')) return json(200, []);
    return json(404, {});
  });
  return render(<ProjectPage theme={theme} apiHost="" apiPort="" projectId="p1" currentUserId="me"
    showToast={vi.fn()} onBack={vi.fn()} onChanged={vi.fn()} onOpenDoc={vi.fn()} {...extra} />);
}

describe('ProjectPage', () => {
  beforeEach(() => vi.clearAllMocks());

  it('shows the name, my role, and only the controls my role allows', async () => {
    mount({ 'GET /v1/projects/p1': json(200, proj()) });
    expect(await screen.findByRole('heading', { name: /Q3 Audit/ })).toBeTruthy();
    expect(screen.getByText('Contributor')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Edit project' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete project' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Leave project' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Documents', selected: true })).toBeTruthy();
  });

  it('shows the Phone tab only when can.phone', async () => {
    const { unmount } = render_(proj());
    await screen.findByRole('heading', { name: /Q3 Audit/ });
    expect(screen.queryByRole('tab', { name: 'Phone' })).toBeNull();
    unmount();
    render_(proj({ can: can({ phone: true }) }));
    expect(await screen.findByRole('tab', { name: 'Phone' })).toBeTruthy();
  });

  it('leaving asks first, removes me, and goes back', async () => {
    const props = mount({ 'GET /v1/projects/p1': json(200, proj()), 'DELETE /v1/projects/p1/members/me': json(204, null) });
    fireEvent.click(await screen.findByRole('button', { name: 'Leave project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm leave' }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
    expect(props.onChanged).toHaveBeenCalled();
  });

  it('previews a project description without overwriting the existing one', async () => {
    mount({ 'GET /v1/projects/p1': json(200, proj({ my_role: 'maintainer', can: can({ edit: true }) })),
      'POST /v1/projects/p1/description-draft': json(200, { description: 'Review findings' }) });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project' }));
    fireEvent.click(screen.getByText('Generate description'));
    await screen.findByText('Review findings');
    expect(screen.getByLabelText('Project description')).toHaveValue('Evidence');
    fireEvent.click(screen.getByText('Use draft'));
    expect(screen.getByLabelText('Project description')).toHaveValue('Review findings');
    expect(apiFetch.mock.calls.some(([, , , opts]) => opts?.method === 'PATCH')).toBe(false);
  });

  it('a Maintainer edits the name and description', async () => {
    const saved = proj({ name: 'Q4 Audit', my_role: 'maintainer', can: can({ edit: true }) });
    mount({ 'GET /v1/projects/p1': json(200, proj({ my_role: 'maintainer', can: can({ edit: true }) })),
      'PATCH /v1/projects/p1': json(200, saved) });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project' }));
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Q4 Audit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('heading', { name: /Q4 Audit/ })).toBeTruthy();
    const patch = apiFetch.mock.calls.find(([, , , o]) => o?.method === 'PATCH');
    expect(JSON.parse(patch[3].body)).toEqual({ name: 'Q4 Audit', description: 'Evidence' });
  });

  it('reloads after a refusal so stale controls disappear', async () => {
    let n = 0;
    mount({
      'GET /v1/projects/p1': () => json(200, n++ === 0
        ? proj({ my_role: 'maintainer', can: can({ edit: true }) })
        : proj({ my_role: 'reader', can: can({ file_docs: false }) })),
      'PATCH /v1/projects/p1': json(403, { detail: { error: 'insufficient_role', required: 'maintainer' } }),
    });
    fireEvent.click(await screen.findByRole('button', { name: 'Edit project' }));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.getByText('Reader')).toBeTruthy());
    expect(screen.queryByRole('button', { name: 'Edit project' })).toBeNull();
  });

  it('a project I can no longer see sends me back with the notice', async () => {
    const props = mount({ 'GET /v1/projects/p1': json(404, { detail: { error: 'not_found',
      message: "This project doesn't exist or you don't have access." } }) });
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
    expect(props.onChanged).toHaveBeenCalled();
    expect(props.onChanged.mock.invocationCallOrder[0]).toBeLessThan(props.onBack.mock.invocationCallOrder[0]);
    expect(props.showToast).toHaveBeenCalledWith("This project doesn't exist or you don't have access.", 5000);
  });

  it('Ask about this project calls onAskProject with the project', async () => {
    const onAskProject = vi.fn();
    mount({ 'GET /v1/projects/p1': json(200, proj({ my_role: 'reader' })) }, { onAskProject });
    const button = await screen.findByRole('button', { name: 'Ask about this project' });
    expect(button.textContent).toContain('Ask about this project');
    fireEvent.click(button);
    expect(onAskProject).toHaveBeenCalledWith({ id: 'p1', name: 'Q3 Audit' });
  });

  it('offers no Ask button where chat is not available', async () => {
    mount({ 'GET /v1/projects/p1': json(200, proj()) });
    await screen.findByRole('heading', { name: /Q3 Audit/ });
    expect(screen.queryByRole('button', { name: 'Ask about this project' })).toBeNull();
  });

  // The server answers a project chat only for a member (admin_ok=False): a site admin looking at a project
  // they aren't in sees the page, with admin powers (`can`), but has no role (`my_role` is null).
  it('a member with chat sees the Ask button, at every role', async () => {
    for (const role of ['reader', 'contributor', 'maintainer', 'owner']) {
      const { unmount } = render_(proj({ my_role: role }), { onAskProject: vi.fn() });
      expect(await screen.findByRole('button', { name: 'Ask about this project' })).toBeTruthy();
      unmount();
    }
  });

  it('a site admin who is not a member does not see the Ask button, though they can manage the project', async () => {
    const adminCan = can({ edit: true, manage_members: true, manage_owners: true, remove_docs: true, delete: true, leave: false });
    render_(proj({ my_role: null, can: adminCan }), { onAskProject: vi.fn(), isAdmin: true });
    expect(await screen.findByRole('button', { name: 'Delete project' })).toBeTruthy();
    expect(screen.queryByRole('tab', { name: 'Playground' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Ask about this project' })).toBeNull();
  });

  // jsdom has no layout, so this pins the rules that make it fit (measured in Chromium at 320-412 px:
  // without them the name shrank to 0 px and "Delete project" ran off the screen).
  it('on a narrow screen the buttons go below the name, and wrap among themselves, rather than squeezing it', async () => {
    render_(proj({ my_role: 'owner', can: can({ edit: true, delete: true }) }), { onAskProject: vi.fn() });
    const del = await screen.findByRole('button', { name: 'Delete project' });
    const buttons = del.parentElement;
    const header = buttons.parentElement;
    const nameColumn = screen.getByRole('heading', { name: /Q3 Audit/ }).parentElement;
    expect(header.className).toContain('flex-wrap');
    expect(buttons.className).toContain('flex-wrap');
    expect(buttons.className).not.toContain('shrink-0');
    expect(nameColumn.className).toMatch(/\bbasis-/);
  });

  it('a member without the chat capability does not see the Ask button', async () => {
    render_(proj({ my_role: 'owner', can: can({ delete: true }) }), {});
    expect(await screen.findByRole('button', { name: 'Delete project' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Ask about this project' })).toBeNull();
  });

  it('an Owner deletes the project after confirming', async () => {
    const props = mount({ 'GET /v1/projects/p1': json(200, proj({ my_role: 'owner', can: can({ delete: true }) })),
      'DELETE /v1/projects/p1': json(204, null) });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete project' }));
    expect(screen.getByText(/a document only this project held is deleted/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(props.onBack).toHaveBeenCalled());
  });
});
