import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import PhoneTab from './PhoneTab';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

const PROJECT = { id: '9d0f6c1e-2b3a-4c5d-8e7f-1a2b3c4d5e6f', name: 'Q3 Audit' };
const L1 = '11111111-1111-4111-8111-111111111111';
const L2 = '22222222-2222-4222-8222-222222222222';
const P_ON = '33333333-3333-4333-8333-333333333333';
const P_OFF = '44444444-4444-4444-8444-444444444444';

const can = (over = {}) => ({ manage: false, attach: false, changeAttachment: false, detach: false, ...over });
const line = (over = {}) => ({
  id: L1, name: 'Front desk', extension: '810', project: null, profile: null, access: 'verified', projectAccess: true,
  can: can(), ...over,
});
const onThis = (over = {}) => line({ project: { id: PROJECT.id, name: PROJECT.name }, ...over });
const profiles = [
  { id: P_ON, name: 'The Librarian', description: '', isDefault: false, builtin: false },
];

function mount(lines, { profileList = profiles } = {}) {
  const state = { sent: [], lines };
  apiFetch.mockImplementation(async (h, p, path, opts = {}) => {
    const method = opts.method ?? 'GET';
    if (path.endsWith('/projects/' + PROJECT.id)) {
      state.sent.push({ method, path });
      return json(200, { ok: true });
    }
    if (path === '/v1/phone/lines') return json(200, state.lines);
    if (path === '/v1/chat/profiles') return json(200, { profiles: profileList });
    if (/^\/v1\/phone\/lines\/[^/]+\/attachment$/.test(path)) {
      state.sent.push({ method, path, body: opts.body ? JSON.parse(opts.body) : undefined });
      return json(200, state.lines[0]);
    }
    return json(404, {});
  });
  const props = { theme, apiHost: '', apiPort: '', project: PROJECT, showToast: vi.fn() };
  render(<PhoneTab {...props} />);
  return { state, props };
}

describe('PhoneTab', () => {
  beforeEach(() => vi.clearAllMocks());

  it('adds or removes one pairing at a time across shared lines', async () => {
    const shared = { routing: 'assigned', can: can({ manage: true }) };
    const { state } = mount([line(shared), line({ ...shared, id: L2, name: 'Desk B', assignedProjects: [PROJECT] })]);
    const add = await screen.findByLabelText(/Front desk/);
    expect(add.checked).toBe(false);
    fireEvent.click(add);
    const remove = screen.getByLabelText(/Desk B/);
    await waitFor(() => expect(remove.disabled).toBe(false));
    expect(remove.checked).toBe(true);
    fireEvent.click(remove);
    await waitFor(() => expect(state.sent).toEqual([
      { method: 'PUT', path: `/v1/phone/lines/${L1}/projects/${PROJECT.id}` },
      { method: 'DELETE', path: `/v1/phone/lines/${L2}/projects/${PROJECT.id}` },
    ]));
  });

  it('puts the project on a free line I manage', async () => {
    const { state } = mount([line({ can: can({ manage: true, attach: true }) }), line({ id: L2, name: 'Back', extension: null, can: can({ manage: true }) })]);
    const select = await screen.findByLabelText('Line');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Front desk · ext 810']);
    expect(screen.getByLabelText('Verified users only').checked).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Put on the line' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0]).toEqual({ method: 'PUT', path: `/v1/phone/lines/${L1}/attachment`,
      body: { projectId: PROJECT.id, profileId: null, access: 'verified' } });
  });

  it('warns when Anyone is chosen', async () => {
    mount([line({ can: can({ manage: true, attach: true }) })]);
    await screen.findByLabelText('Line');
    expect(screen.queryByText(/Anyone who calls this line/)).toBeNull();
    fireEvent.click(screen.getByLabelText('Anyone'));
    expect(screen.getByText('Anyone who calls this line hears answers drawn from this project.')).toBeTruthy();
  });

  it('offers only enabled profiles', async () => {
    mount([line({ can: can({ manage: true, attach: true }) })]);
    const select = await screen.findByLabelText('Answers as');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Default profile', 'The Librarian']);
  });

  it('names a line without an extension by its name alone', async () => {
    mount([line({ extension: null, can: can({ manage: true, attach: true }) })]);
    const select = await screen.findByLabelText('Line');
    expect([...select.options].map((o) => o.textContent)).toEqual(['Front desk']);
  });

  it('changes access on the attached line without managing it', async () => {
    const { state } = mount([onThis({ profile: { id: P_ON, name: 'The Librarian', enabled: true }, can: can({ changeAttachment: true }) })]);
    expect(await screen.findByText('On Front desk (ext 810)')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Anyone'));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0].body).toEqual({ projectId: PROJECT.id, profileId: P_ON, access: 'anyone' });
    expect(screen.queryByRole('button', { name: 'Put on the line' })).toBeNull();
  });

  it('lists every line the project is on, each with its own controls', async () => {
    mount([onThis({ can: can({ changeAttachment: true }) }), onThis({ id: L2, name: 'Back', extension: null, can: can({ changeAttachment: true }) })]);
    expect(await screen.findByText('On Front desk (ext 810)')).toBeTruthy();
    expect(screen.getByText('On Back')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Save' })).toHaveLength(2);
  });

  it('takes the project off after asking', async () => {
    const { state } = mount([onThis({ can: can({ detach: true }) })]);
    fireEvent.click(await screen.findByRole('button', { name: 'Take off the line' }));
    expect(screen.getByText('Take Q3 Audit off Front desk? The line switches off until a project is put on it again.')).toBeTruthy();
    expect(state.sent).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Take off' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0]).toMatchObject({ method: 'DELETE', path: `/v1/phone/lines/${L1}/attachment` });
  });

  it('gives the line its access back with the same values, even for a switched-off profile', async () => {
    const { state } = mount([onThis({ access: 'anyone', projectAccess: false, profile: { id: P_OFF, name: 'Old', enabled: false },
      can: can({ changeAttachment: true }) })]);
    expect(await screen.findByText("Front desk can't read this project any more.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Give access again' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0]).toMatchObject({ method: 'PUT', body: { projectId: PROJECT.id, profileId: P_OFF, access: 'anyone' } });
  });

  it('gives the line its access back with its stored values, never the unsaved form', async () => {
    const { state } = mount([onThis({ access: 'verified', projectAccess: false, profile: { id: P_ON, name: 'The Librarian', enabled: true },
      can: can({ changeAttachment: true }) })]);
    expect(await screen.findByText("Front desk can't read this project any more.")).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Anyone'));
    fireEvent.change(screen.getByLabelText('Answers as'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Give access again' }));
    await waitFor(() => expect(state.sent).toHaveLength(1));
    expect(state.sent[0]).toMatchObject({ method: 'PUT', path: `/v1/phone/lines/${L1}/attachment` });
    expect(state.sent[0].body).toEqual({ projectId: PROJECT.id, profileId: P_ON, access: 'verified' });
  });

  it('says how to get a line when none is free', async () => {
    mount([line({ can: can({ manage: true }) })]);
    expect(await screen.findByText("You don't manage a free line. An admin can make you a line's manager.")).toBeTruthy();
    expect(within(document.body).queryByRole('button', { name: 'Put on the line' })).toBeNull();
  });
});
