import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import LibraryPage from './LibraryPage';

vi.mock('../../utils/apiFetch', () => ({ apiFetch: vi.fn() }));
import { apiFetch } from '../../utils/apiFetch';

const theme = {
  bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '',
  textSecondary: '', textMuted: '', hover: '',
};
const json = (status, body) => ({ ok: status < 400, status, json: async () => body });

// d1: my own upload — full control (remove, retag, file into a project).
// d2: shared with me — it's my entry too (I can retag and remove my own
// copy), but I never uploaded it, so I can't file it into a project.
// d3: not in my library at all — I only see it because it's in a project I
// can see. Nothing here is mine to change.
const docs = [
  {
    doc_id: 'd1', file_name: 'Owned.pdf', state: 'indexed', tags: ['x'],
    projects: [], in_library: true, added_via: 'upload', shared_by: null,
  },
  {
    doc_id: 'd2', file_name: 'Teammate.pdf', state: 'indexed', tags: [],
    projects: [{ id: 'p1', name: 'Project A', document_id: 'pa-2', version: 1, versions_count: 1 },
               { id: 'p2', name: 'Project B', document_id: 'pb-2', version: 1, versions_count: 1 }],
    in_library: true, added_via: 'shared', shared_by: { id: 'u2', name: 'Ann' },
  },
  {
    doc_id: 'd3', file_name: 'ViaProject.pdf', state: 'indexed', tags: [],
    projects: [{ id: 'p1', name: 'Project A', document_id: 'pa-3', version: 1, versions_count: 1 }],
    in_library: false, added_via: null, shared_by: null,
  },
];

const canFor = (role) => ({
  edit: role === 'owner' || role === 'maintainer', manage_members: role === 'owner' || role === 'maintainer',
  manage_owners: role === 'owner', file_docs: role !== 'reader', remove_docs: role === 'owner' || role === 'maintainer',
  delete: role === 'owner', leave: true,
});
const projects = [
  { id: 'p1', name: 'Project A', description: null, my_role: 'owner', member_count: 1, doc_count: 2, can: canFor('owner') },
  { id: 'p2', name: 'Project B', description: null, my_role: 'contributor', member_count: 3, doc_count: 1, can: canFor('contributor') },
];

function mount({ showToast = vi.fn(), tab = 'Documents' } = {}) {
  apiFetch.mockImplementation(async (host, port, path) => {
    if (path === '/v1/docs/d1/shares') return json(200, []);
    if (path.startsWith('/v1/docs')) return json(200, docs);
    if (path === '/v1/projects') return json(200, projects);
    if (path.startsWith('/v1/projects/')) return json(204, {});
    return json(404, {});
  });
  render(
    <LibraryPage theme={theme} apiHost="" apiPort="" showToast={showToast} darkMode={false} effectiveIsMobile={false} />
  );
  fireEvent.click(screen.getByRole('tab', { name: tab }));
}

// The Library opens on Projects; these look at the Documents tab.
const onDocuments = () => fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));

const docsCalls = () => apiFetch.mock.calls.filter(([, , path]) => path.startsWith('/v1/docs'));

describe('LibraryPage', () => {
  it('opens on Projects, the first tab', async () => {
    apiFetch.mockImplementation(async (h, p, path) => json(200, path === '/v1/projects' ? projects : docs));
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    const tabs = screen.getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Projects', 'Documents', 'Playground']);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(await screen.findByRole('button', { name: 'Open project Project A' })).toBeTruthy();
    expect(screen.queryByTestId('doc-row-d1')).toBeNull();
  });

  beforeEach(() => vi.clearAllMocks());

  it('offers Share only on rows I uploaded, and opens the share dialog', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    expect(screen.queryByRole('button', { name: 'Share Teammate.pdf' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share ViaProject.pdf' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Share Owned.pdf' }));
    expect(await screen.findByRole('dialog', { name: 'Share Owned.pdf' })).toBeTruthy();
  });

  it('fetches docs and projects on mount and renders library and via-project rows', async () => {
    mount();
    expect(await screen.findByText('Owned.pdf')).toBeInTheDocument();
    expect(screen.getByText('Teammate.pdf')).toBeInTheDocument();
    expect(screen.getByText('ViaProject.pdf')).toBeInTheDocument();
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/projects'));
    expect(docsCalls().length).toBeGreaterThan(0);
  });

  it('says each document\'s indexing state in plain words', async () => {
    mount();
    const row = await screen.findByTestId('doc-row-d1');
    expect(within(row).getByText('Indexed')).toBeTruthy();
  });

  it('issues a q= search request after typing in the search box', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    fireEvent.change(screen.getByLabelText(/search documents/i), { target: { value: 'foo' } });
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/docs?q=foo'));
  });

  it('issues a project_id= request when a project filter is selected', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    fireEvent.change(screen.getByLabelText(/filter by project/i), { target: { value: 'p1' } });
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/docs?project_id=p1'));
  });

  it('gives an uploaded library row a remove control, a tag editor and a + project select', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    const row = screen.getByTestId('doc-row-d1');
    expect(within(row).getByRole('button', { name: 'Remove Owned.pdf from my library' })).toBeInTheDocument();
    expect(within(row).getByLabelText(/^add tag to owned\.pdf$/i)).toBeInTheDocument();
    expect(within(row).getByLabelText(/add owned\.pdf to project/i)).toBeInTheDocument();
    expect(within(row).queryByText(/shared by/i)).toBeNull();
    expect(within(row).queryByText(/via project/i)).toBeNull();
  });

  it('gives a shared library row a "shared by" badge, a remove control and a tag editor, but no + project select', async () => {
    mount();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    expect(within(row).getByText(/shared by ann/i)).toBeInTheDocument();
    expect(within(row).getByRole('button', { name: 'Remove Teammate.pdf from my library' })).toBeInTheDocument();
    expect(within(row).getByLabelText(/^add tag to teammate\.pdf$/i)).toBeInTheDocument();
    expect(within(row).queryByLabelText(/add teammate\.pdf to project/i)).toBeNull();
  });

  it('never shows the + project select on a shared row, even when addable projects exist', async () => {
    const localDocs = [
      {
        doc_id: 'd2', file_name: 'Teammate.pdf', state: 'indexed', tags: [],
        projects: [], in_library: true, added_via: 'shared', shared_by: { id: 'u2', name: 'Ann' },
      },
    ];
    apiFetch.mockImplementation(async (host, port, path) => {
      if (path.startsWith('/v1/docs')) return json(200, localDocs);
      if (path === '/v1/projects') return json(200, projects);
      return json(404, {});
    });
    render(
      <LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} darkMode={false} effectiveIsMobile={false} />
    );
    onDocuments();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    // Both p1 and p2 are unlinked and addable — if the select only checked
    // `addable.length > 0` it would render here. It must not: a shared entry
    // was never uploaded, so its holder can't file it anywhere.
    expect(within(row).queryByLabelText(/add teammate\.pdf to project/i)).toBeNull();
  });

  it('gives a via-project-only row a "via project" badge and no remove control or tag editor', async () => {
    mount();
    await screen.findByText('ViaProject.pdf');
    const row = screen.getByTestId('doc-row-d3');
    expect(within(row).getByText(/via project/i)).toBeInTheDocument();
    expect(within(row).queryByText(/shared by/i)).toBeNull();
    expect(within(row).queryByRole('button', { name: /remove viaproject\.pdf from my library/i })).toBeNull();
    expect(within(row).queryByLabelText(/add tag to viaproject\.pdf/i)).toBeNull();
  });

  it('PATCHes tags when a library holder adds a tag', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    const row = screen.getByTestId('doc-row-d1');
    fireEvent.change(within(row).getByLabelText(/^add tag to owned\.pdf$/i), { target: { value: 'y' } });
    fireEvent.click(within(row).getByLabelText(/confirm add tag/i));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/docs/d1', expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ tags: ['x', 'y'] }),
    })));
  });

  it('renders one chip per linked project', async () => {
    mount();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    expect(within(row).getByText('Project A')).toBeInTheDocument();
    expect(within(row).getByText('Project B')).toBeInTheDocument();
  });

  it('PUTs a link when an uploader picks a project from the add select', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    const row = screen.getByTestId('doc-row-d1');
    fireEvent.change(within(row).getByLabelText(/add owned\.pdf to project/i), { target: { value: 'p2' } });
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/projects/p2/docs/d1', { method: 'PUT' }));
  });

  it('shows × on a chip only where the caller may remove documents', async () => {
    mount();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    expect(within(row).getByLabelText(/remove teammate\.pdf from project a/i)).toBeInTheDocument();
    expect(within(row).queryByLabelText(/remove teammate\.pdf from project b/i)).toBeNull();
  });

  it('shows × only where the caller may remove documents, even on the uploader\'s own row', async () => {
    const localDocs = [
      {
        doc_id: 'd1', file_name: 'Owned.pdf', state: 'indexed', tags: [],
        projects: [{ id: 'p1', name: 'Project A' }, { id: 'p2', name: 'Project B' }],
        in_library: true, added_via: 'upload', shared_by: null,
      },
    ];
    apiFetch.mockImplementation(async (host, port, path) => {
      if (path.startsWith('/v1/docs')) return json(200, localDocs);
      if (path === '/v1/projects') return json(200, projects);
      return json(404, {});
    });
    render(
      <LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} darkMode={false} effectiveIsMobile={false} />
    );
    onDocuments();
    await screen.findByText('Owned.pdf');
    const row = screen.getByTestId('doc-row-d1');
    // p1 is caller-owned, p2 isn't — uploading the doc doesn't grant a say
    // over a project the caller doesn't own.
    expect(within(row).getByLabelText(/remove owned\.pdf from project a/i)).toBeInTheDocument();
    expect(within(row).queryByLabelText(/remove owned\.pdf from project b/i)).toBeNull();
  });

  it('DELETEs the link and reloads the list when × is clicked', async () => {
    mount();
    await screen.findByText('Teammate.pdf');
    const before = docsCalls().length;
    fireEvent.click(within(screen.getByTestId('doc-row-d2')).getByLabelText(/remove teammate\.pdf from project a/i));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/projects/p1/documents/pa-2', { method: 'DELETE' }));
    await waitFor(() => expect(docsCalls().length).toBeGreaterThan(before));
  });

  it('guards against a double-click on × — only one DELETE fires while the link change is in flight', async () => {
    let resolveDelete;
    apiFetch.mockImplementation(async (host, port, path, opts) => {
      if (path === '/v1/projects/p1/documents/pa-2' && opts?.method === 'DELETE') {
        return new Promise((resolve) => {
          resolveDelete = () => resolve(json(204, {}));
        });
      }
      if (path.startsWith('/v1/docs')) return json(200, docs);
      if (path === '/v1/projects') return json(200, projects);
      if (path.startsWith('/v1/projects/')) return json(204, {});
      return json(404, {});
    });
    render(
      <LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} darkMode={false} effectiveIsMobile={false} />
    );
    onDocuments();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    const removeBtn = within(row).getByLabelText(/remove teammate\.pdf from project a/i);

    fireEvent.click(removeBtn);
    fireEvent.click(removeBtn);

    const deleteCalls = () => apiFetch.mock.calls.filter(
      ([, , path, opts]) => path === '/v1/projects/p1/documents/pa-2' && opts?.method === 'DELETE'
    );
    // Give the second click's event handler a chance to run before asserting
    // only one request actually went out.
    await waitFor(() => expect(deleteCalls().length).toBe(1));

    const before = docsCalls().length;
    resolveDelete();
    await waitFor(() => expect(docsCalls().length).toBeGreaterThan(before));
  });

  it('offers only unlinked projects in the add select', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    const select = within(screen.getByTestId('doc-row-d1')).getByLabelText(/add owned\.pdf to project/i);
    const values = Array.from(select.querySelectorAll('option')).map((o) => o.value);
    expect(values).toEqual(['', 'p1', 'p2']);
  });

  it('confirming a removal explains that others keep their copies and DELETEs only the caller\'s entry', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    const row = screen.getByTestId('doc-row-d1');
    fireEvent.click(within(row).getByRole('button', { name: 'Remove Owned.pdf from my library' }));
    expect(within(row).getByText(/people and projects that have it keep their copies/i)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: /confirm remove/i }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/docs/d1', { method: 'DELETE' }));
  });

  it('reloads projects after a refused unlink so a stale × disappears', async () => {
    let projectLoads = 0;
    apiFetch.mockImplementation(async (host, port, path, opts) => {
      if (path === '/v1/projects/p1/documents/pa-2' && opts?.method === 'DELETE') {
        return { ok: false, status: 403, json: async () => ({ detail: { error: 'forbidden', message: 'no' } }) };
      }
      if (path.startsWith('/v1/docs')) return json(200, docs);
      if (path === '/v1/projects') {
        projectLoads += 1;
        // After the first load the caller has been demoted to contributor in p1.
        return json(200, projectLoads === 1 ? projects : [{ ...projects[0], my_role: 'contributor', can: canFor('contributor') }, projects[1]]);
      }
      return json(404, {});
    });
    render(
      <LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} darkMode={false} effectiveIsMobile={false} />
    );
    onDocuments();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    fireEvent.click(within(row).getByLabelText(/remove teammate\.pdf from project a/i));
    await waitFor(() => expect(projectLoads).toBe(2));
    await waitFor(() => expect(within(screen.getByTestId('doc-row-d2')).queryByLabelText(/remove teammate\.pdf from project a/i)).toBeNull());
  });

  it('shows the describeRefusal notice, not "HTTP 404", when an unlink is refused', async () => {
    const showToast = vi.fn();
    apiFetch.mockImplementation(async (host, port, path, opts) => {
      if (path === '/v1/projects/p1/documents/pa-2' && opts?.method === 'DELETE') {
        return { ok: false, status: 404, json: async () => ({ detail: { error: 'not_found', message: 'nope' } }) };
      }
      if (path.startsWith('/v1/docs')) return json(200, docs);
      if (path === '/v1/projects') return json(200, projects);
      return json(404, {});
    });
    render(
      <LibraryPage theme={theme} apiHost="" apiPort="" showToast={showToast} darkMode={false} effectiveIsMobile={false} />
    );
    onDocuments();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    fireEvent.click(within(row).getByLabelText(/remove teammate\.pdf from project a/i));

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const [message] = showToast.mock.calls[0];
    expect(message).not.toMatch(/HTTP 404/);
    expect(message).toMatch(/doesn't exist or you don't have access/i);
  });
  it('offers only projects where the caller may file documents in the + project select', async () => {
    apiFetch.mockImplementation(async (h, p, path) => {
      if (path.startsWith('/v1/docs')) return json(200, docs);
      if (path === '/v1/projects') return json(200, [...projects,
        { id: 'p3', name: 'Read only', my_role: 'reader', member_count: 2, doc_count: 0, can: canFor('reader') }]);
      return json(404, {});
    });
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    onDocuments();
    const select = await screen.findByLabelText('Add Owned.pdf to project');
    expect([...select.options].map((o) => o.textContent)).toEqual(['+ project', 'Project A', 'Project B']);
  });

  it('switches to the Projects tab and opens a project page', async () => {
    mount();
    await screen.findByText('Owned.pdf');
    apiFetch.mockImplementation(async (h, p, path) => {
      if (path === '/v1/projects') return json(200, projects);
      if (path === '/v1/projects/p2') return json(200, projects[1]);
      if (path.startsWith('/v1/docs')) return json(200, []);
      return json(404, {});
    });
    fireEvent.click(screen.getByRole('tab', { name: 'Projects' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open project Project B' }));
    expect(await screen.findByRole('heading', { name: /Project B/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Projects/ }));
    expect(await screen.findByRole('button', { name: 'Open project Project A' })).toBeTruthy();
  });

  it('hands the project page an Ask about this project that reaches the chat', async () => {
    const onAskProject = vi.fn();
    apiFetch.mockImplementation(async (h, p, path) => {
      if (path === '/v1/projects') return json(200, projects);
      if (path === '/v1/projects/p2') return json(200, projects[1]);
      if (path.startsWith('/v1/docs')) return json(200, []);
      return json(404, {});
    });
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} onAskProject={onAskProject} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Projects' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open project Project B' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask about this project' }));
    expect(onAskProject).toHaveBeenCalledWith({ id: 'p2', name: 'Project B' });
  });

  it('reloads the documents after a change made on a project page', async () => {
    let filed = false;
    apiFetch.mockImplementation(async (h, p, path, opts) => {
      if (path === '/v1/projects') return json(200, projects);
      if (path === '/v1/projects/p2') return json(200, projects[1]);
      if (path.startsWith('/v1/projects/p2/docs/') && opts?.method === 'PUT') { filed = true; return json(204, null); }
      if (path === '/v1/projects/p2/documents') return json(200, []);
      if (path.startsWith('/v1/docs')) {
        return json(200, docs.map((d) => (filed && d.doc_id === 'd1' ? { ...d, projects: [{ id: 'p2', name: 'Project B' }] } : d)));
      }
      return json(404, {});
    });
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    onDocuments();
    await screen.findByText('Owned.pdf');
    fireEvent.click(screen.getByRole('tab', { name: 'Projects' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Open project Project B' }));
    fireEvent.change(await screen.findByLabelText('File a document into this project'), { target: { value: 'd1' } });
    await waitFor(() => expect(filed).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: 'Projects' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Documents' }));
    const row = await screen.findByTestId('doc-row-d1');
    await waitFor(() => expect(within(row).queryByText('No project')).toBeNull());
  });

  it('shows each chip with the version the project is on, and the chip opens the project', async () => {
    mount();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    expect(within(row).getAllByText('· v1')).toHaveLength(2);
    fireEvent.click(within(row).getByRole('button', { name: 'Open project Project A' }));
    await waitFor(() => expect(apiFetch.mock.calls.some(([, , path]) => path === '/v1/projects/p1')).toBe(true));
  });

  it('asks before × removes a document that has several versions', async () => {
    const versioned = docs.map((d) => (d.doc_id === 'd2'
      ? { ...d, projects: [{ id: 'p1', name: 'Project A', document_id: 'pa-2', version: 3, versions_count: 3 }] } : d));
    apiFetch.mockImplementation(async (host, port, path, opts) => {
      if (path.startsWith('/v1/docs')) return json(200, versioned);
      if (path === '/v1/projects') return json(200, projects);
      if (opts?.method === 'DELETE') return json(204, {});
      return json(404, {});
    });
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    onDocuments();
    await screen.findByText('Teammate.pdf');
    const row = screen.getByTestId('doc-row-d2');
    fireEvent.click(within(row).getByLabelText(/remove teammate\.pdf from project a/i));
    expect(within(row).getByText('Remove Teammate.pdf and its 3 versions from Project A?')).toBeInTheDocument();
    expect(apiFetch.mock.calls.some(([, , , o]) => o?.method === 'DELETE')).toBe(false);
    fireEvent.click(within(row).getByRole('button', { name: 'Confirm remove from Project A' }));
    await waitFor(() => expect(apiFetch).toHaveBeenCalledWith('', '', '/v1/projects/p1/documents/pa-2', { method: 'DELETE' }));
  });

  it('says when a project has a newer version of my copy and opens the current one', async () => {
    const onOpen = vi.fn(async () => {});
    const behind = docs.map((d) => (d.doc_id === 'd1' ? { ...d, newer_in: [{
      project: { id: 'p2', name: 'Project B' }, document_id: 'pb-9', version: 1, current_version: 3,
      current_doc_id: 'h3', current_name: 'Owned v3.pdf', is_current: false }] } : d));
    apiFetch.mockImplementation(async (host, port, path) => {
      if (path.startsWith('/v1/docs')) return json(200, behind);
      if (path === '/v1/projects') return json(200, projects);
      return json(404, {});
    });
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} onOpen={onOpen} />);
    onDocuments();
    const row = await screen.findByTestId('doc-row-d1');
    expect(within(row).getByText(/Project B has a newer version \(v3\)/)).toBeInTheDocument();
    fireEvent.click(within(row).getByRole('button', { name: 'Open current version from Project B' }));
    await waitFor(() => expect(onOpen).toHaveBeenCalledWith({ doc_id: 'h3', file_name: 'Owned v3.pdf' }));
  });

  it('files through the name-match dialog when the project already has the name', async () => {
    const detail = { error: 'name_exists', message: 'm', document: { id: 'pb-1', name: 'Owned.pdf', version: 1 } };
    apiFetch.mockImplementation(async (host, port, path, opts) => {
      if (path.startsWith('/v1/docs')) return json(200, docs);
      if (path === '/v1/projects') return json(200, projects);
      if (path === '/v1/projects/p2/docs/d1' && opts?.method === 'PUT') return { ok: false, status: 409, json: async () => ({ detail }) };
      if (path === '/v1/projects/p2/docs/d1?keep_both=true') return json(201, { document_id: 'n', version: 1 });
      return json(404, {});
    });
    render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
    onDocuments();
    const row = await screen.findByTestId('doc-row-d1');
    fireEvent.change(within(row).getByLabelText(/add owned\.pdf to project/i), { target: { value: 'p2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Keep both' }));
    await waitFor(() => expect(apiFetch.mock.calls.some(([, , path]) => path === '/v1/projects/p2/docs/d1?keep_both=true')).toBe(true));
  });
});

describe('LibraryPage — New project', () => {
  beforeEach(() => vi.clearAllMocks());

  // Projects the server holds; a successful POST adds to it, so the reload
  // after creating shows the new project exactly as the real server would.
  function mountWithProjects({ postStatus = 201, onProjectsChanged = vi.fn(), showToast = vi.fn() } = {}) {
    const serverProjects = [];
    apiFetch.mockImplementation(async (host, port, path, opts) => {
      if (path === '/v1/projects' && opts?.method === 'POST') {
        if (postStatus >= 400) {
          return { ok: false, status: postStatus, json: async () => ({ detail: 'boom' }) };
        }
        const body = JSON.parse(opts.body);
        const created = { id: 'p9', ...body, my_role: 'owner', member_count: 1, doc_count: 0, can: canFor('owner') };
        serverProjects.push(created);
        return json(201, created);
      }
      if (path === '/v1/projects') return json(200, [...serverProjects]);
      if (path.startsWith('/v1/docs')) return json(200, [docs[0]]);
      return json(404, {});
    });
    render(
      <LibraryPage theme={theme} apiHost="" apiPort="" showToast={showToast}
        onProjectsChanged={onProjectsChanged} />
    );
    onDocuments();
    return { onProjectsChanged, showToast };
  }
  const postCalls = () => apiFetch.mock.calls.filter(([, , p, o]) => p === '/v1/projects' && o?.method === 'POST');

  it('creates a project, then offers it in the filter and on the row\'s + project select', async () => {
    const { onProjectsChanged, showToast } = mountWithProjects();
    await screen.findByText('Owned.pdf');
    // No projects yet: nothing to file into.
    expect(screen.queryByLabelText(/add owned\.pdf to project/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /new project/i }));
    const create = screen.getByRole('button', { name: 'Create' });
    expect(create).toBeDisabled(); // a name is required
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: '  Thesis  ' } });
    fireEvent.click(create);

    await waitFor(() => expect(postCalls()).toHaveLength(1));
    expect(JSON.parse(postCalls()[0][3].body)).toEqual({ name: 'Thesis', description: null });
    const picker = await screen.findByLabelText(/add owned\.pdf to project/i);
    expect(within(picker).getByRole('option', { name: 'Thesis' })).toBeInTheDocument();
    expect(within(screen.getByLabelText(/filter by project/i)).getByRole('option', { name: 'Thesis' }))
      .toBeInTheDocument();
    expect(screen.queryByRole('form', { name: 'New project' })).toBeNull();
    expect(onProjectsChanged).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenCalledWith('Project "Thesis" created.', 3000);
  });

  it('sends the description when one is given', async () => {
    mountWithProjects();
    await screen.findByText('Owned.pdf');
    fireEvent.click(screen.getByRole('button', { name: /new project/i }));
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Lab' } });
    fireEvent.change(screen.getByLabelText('Project description'), { target: { value: ' Shared papers ' } });
    fireEvent.submit(screen.getByRole('form', { name: 'New project' }));
    await waitFor(() => expect(postCalls()).toHaveLength(1));
    expect(JSON.parse(postCalls()[0][3].body)).toEqual({ name: 'Lab', description: 'Shared papers' });
  });

  it('keeps the form and what was typed when the server refuses, with a notice instead of "HTTP 500"', async () => {
    const { onProjectsChanged, showToast } = mountWithProjects({ postStatus: 500 });
    await screen.findByText('Owned.pdf');
    fireEvent.click(screen.getByRole('button', { name: /new project/i }));
    fireEvent.change(screen.getByLabelText('Project name'), { target: { value: 'Thesis' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create' }));

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const [message] = showToast.mock.calls[0];
    expect(message).toMatch(/could not create project: something went wrong on the server/i);
    expect(message).not.toMatch(/HTTP 500/);
    expect(screen.getByLabelText('Project name')).toHaveValue('Thesis');
    expect(onProjectsChanged).not.toHaveBeenCalled();
  });

  it('Cancel and Escape close the form without creating anything', async () => {
    mountWithProjects();
    await screen.findByText('Owned.pdf');
    fireEvent.click(screen.getByRole('button', { name: /new project/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Project name')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /new project/i }));
    fireEvent.keyDown(screen.getByLabelText('Project name'), { key: 'Escape' });
    expect(screen.queryByLabelText('Project name')).toBeNull();
    expect(postCalls()).toHaveLength(0);
  });
});

it('distinguishes unavailable projects from an empty library and retries', async () => {
  let offline = true;
  apiFetch.mockImplementation(async (_, __, path) => {
    if (path === '/v1/projects') return offline ? json(503, {}) : json(200, projects);
    return json(200, []);
  });
  render(<LibraryPage theme={theme} apiHost="" apiPort="" showToast={vi.fn()} />);
  const retry = await screen.findByRole('button', { name: 'Retry projects' });
  expect(screen.queryByText(/No projects yet/)).toBeNull();
  offline = false;
  fireEvent.click(retry);
  expect(await screen.findByText('Project A')).toBeVisible();
});

it('switches tabs with arrow keys and keeps focus on the new tab', () => {
  mount({ tab: 'Projects' });
  fireEvent.keyDown(screen.getByRole('tab', { name: 'Projects' }), { key: 'ArrowRight' });
  expect(screen.getByRole('tab', { name: 'Documents', selected: true })).toHaveFocus();
});
