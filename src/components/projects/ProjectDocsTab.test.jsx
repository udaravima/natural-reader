import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act, cleanup } from '@testing-library/react';
import ProjectDocsTab from './ProjectDocsTab';
import { forgetBatches } from '../../lib/bulkUploadStore';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '' };
const can = (over = {}) => ({ edit: false, manage_members: false, manage_owners: false, file_docs: false,
  remove_docs: false, delete: false, leave: true, ...over });
const project = (over = {}) => ({ id: 'p1', name: 'Q3', my_role: 'contributor', can: can({ file_docs: true }), ...over });
const maintainer = () => project({ my_role: 'maintainer', can: can({ file_docs: true, remove_docs: true }) });
const report = { id: 'x', name: 'report.pdf', version: 2, versions_count: 2, doc_id: 'h2', state: 'indexed' };
const final = { id: 'y', name: 'report-final.pdf', version: 1, versions_count: 1, doc_id: 'h3', state: 'indexed' };
const history = [
  { version: 2, doc_id: 'h2', file_name: 'report.pdf', note: 'fixed table 4', origin: 'upload', origin_version: null, is_current: true, added_by: { id: 'u', name: 'Bob' }, added_at: '2026-10-11T00:00:00Z', state: 'indexed' },
  { version: 1, doc_id: 'h1', file_name: 'report.pdf', note: null, origin: 'upload', origin_version: null, is_current: false, added_by: { id: 'u2', name: 'Alice' }, added_at: '2026-09-28T00:00:00Z', state: 'indexed' },
];
const mineFree = { doc_id: 'd2', file_name: 'Mine.pdf', state: 'indexed', projects: [], added_via: 'upload' };

function api(over = {}) {
  return {
    documents: vi.fn(async () => [report, final]),
    versions: vi.fn(async () => history),
    myDocs: vi.fn(async () => [mineFree]),
    fileDoc: vi.fn(async () => ({ filed: { document_id: 'n', version: 1 } })),
    uploadVersion: vi.fn(async () => ({ version: 3, doc_id: 'h9', restored_from: null, state: 'indexing' })),
    versionFromLibrary: vi.fn(async () => ({ version: 3, doc_id: 'd2', restored_from: null, state: 'indexed' })),
    restoreVersion: vi.fn(async () => ({ version: 3, doc_id: 'h1', restored_from: 1, state: 'indexed' })),
    deleteVersion: vi.fn(async () => null),
    mergeDocuments: vi.fn(async () => report),
    removeDocument: vi.fn(async () => null),
    reindex: vi.fn(async () => ({ ok: true, queued: true })),
    ...over,
  };
}

function mount(p, a = api()) {
  const props = { theme, api: a, project: p, showToast: vi.fn(), onRefused: vi.fn(), onChanged: vi.fn(), onOpenDoc: vi.fn() };
  render(<ProjectDocsTab {...props} />);
  return props;
}

describe('ProjectDocsTab', () => {
  beforeEach(() => vi.clearAllMocks());

  it('lists one row per document with its version count', async () => {
    mount(project());
    expect(await screen.findByText('report.pdf')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'History of report.pdf' }).textContent).toBe('v2 · 2 versions');
    expect(screen.getByRole('button', { name: 'History of report-final.pdf' }).textContent).toBe('v1 · 1 version');
  });

  it('shows a failed load inline with Retry', async () => {
    const a = api({ documents: vi.fn().mockRejectedValueOnce(new Error('Could not load documents.')).mockResolvedValue([report]) });
    mount(project(), a);
    expect((await screen.findByRole('alert')).textContent).toContain('Could not load documents.');
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('report.pdf')).toBeTruthy();
  });

  it('expands the history newest first; old lines offer Open, Restore and Delete by role', async () => {
    const props = mount(maintainer());
    fireEvent.click(await screen.findByRole('button', { name: 'History of report.pdf' }));
    const v1 = await screen.findByTestId('version-1');
    const v2 = screen.getByTestId('version-2');
    expect(v2.textContent).toContain('current');
    expect(v2.textContent).toContain('"fixed table 4"');
    expect(within(v2).queryByRole('button', { name: 'Restore v2' })).toBeNull();
    fireEvent.click(within(v1).getByRole('button', { name: 'Open v1' }));
    expect(props.onOpenDoc).toHaveBeenCalledWith({ doc_id: 'h1', file_name: 'report.pdf' });
    expect(within(v1).getByRole('button', { name: 'Restore v1' })).toBeTruthy();
    expect(within(v1).getByRole('button', { name: 'Delete v1' })).toBeTruthy();
  });

  it('a Contributor can restore but not delete or merge', async () => {
    const a = api();
    const props = mount(project(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'History of report.pdf' }));
    const v1 = await screen.findByTestId('version-1');
    expect(within(v1).queryByRole('button', { name: 'Delete v1' })).toBeNull();
    fireEvent.click(within(v1).getByRole('button', { name: 'Restore v1' }));
    await waitFor(() => expect(a.restoreVersion).toHaveBeenCalledWith('p1', 'x', 1));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('Restored v1 as v3.', 3000));
    fireEvent.click(screen.getByRole('button', { name: 'More actions for report.pdf' }));
    expect(screen.getByRole('menuitem', { name: 'Upload new version' })).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Mark as newer version of…' })).toBeNull();
  });

  it('deletes an old version after an inline confirmation', async () => {
    const a = api();
    mount(maintainer(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'History of report.pdf' }));
    fireEvent.click(within(await screen.findByTestId('version-1')).getByRole('button', { name: 'Delete v1' }));
    expect(screen.getByText(/Delete v1 for good\?/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(a.deleteVersion).toHaveBeenCalledWith('p1', 'x', 1));
  });

  it('uploads a new version from a file with a note', async () => {
    const a = api();
    const props = mount(project(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for report.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Upload new version' }));
    const file = new File(['x'], 'report v3.pdf');
    fireEvent.change(screen.getByLabelText('Choose a file for the new version of report.pdf'), { target: { files: [file] } });
    fireEvent.change(screen.getByLabelText('What changed?'), { target: { value: 'new numbers' } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(a.uploadVersion).toHaveBeenCalledWith('p1', 'x', file, 'new numbers'));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('report v3.pdf is now v3 (indexing…).', 3000));
  });

  it('uploads a new version from my library', async () => {
    const a = api();
    mount(project(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for report.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Upload new version' }));
    fireEvent.change(screen.getByLabelText('New version from my library'), { target: { value: 'd2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(a.versionFromLibrary).toHaveBeenCalledWith('p1', 'x', 'd2', ''));
  });

  it('says so when an uploaded file matched an older version', async () => {
    const a = api({ uploadVersion: vi.fn(async () => ({ version: 3, doc_id: 'h1', restored_from: 1, state: 'indexed' })) });
    const props = mount(project(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for report.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Upload new version' }));
    fireEvent.change(screen.getByLabelText('Choose a file for the new version of report.pdf'), { target: { files: [new File(['x'], 'old.pdf')] } });
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('That file matched v1, so it was restored as v3.', 3000));
  });

  it('merges after a confirmation that names the result', async () => {
    const a = api();
    mount(maintainer(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for report-final.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark as newer version of…' }));
    fireEvent.change(screen.getByLabelText('Mark report-final.pdf as a newer version of'), { target: { value: 'x' } });
    expect(screen.getByText(/report-final\.pdf becomes v3 of report\.pdf, and the row will be called report-final\.pdf\. This can't be undone/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(a.mergeDocuments).toHaveBeenCalledWith('p1', 'x', 'y'));
  });

  it('tells same-named documents apart in the merge picker by version and last uploader', async () => {
    const twinA = { ...report, id: 'a', version: 4, versions_count: 4, updated_by: { id: 'u1', name: 'Cara' } };
    const twinB = { ...report, id: 'b', version: 1, versions_count: 1, updated_by: { id: 'u2', name: 'Olive' } };
    mount(maintainer(), api({ documents: vi.fn(async () => [twinA, twinB, final]) }));
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for report-final.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark as newer version of…' }));
    const options = within(screen.getByLabelText('Mark report-final.pdf as a newer version of'))
      .getAllByRole('option').slice(1).map((o) => o.textContent);
    expect(options).toEqual(['report.pdf · 1 of 2 · v4 · Cara', 'report.pdf · 2 of 2 · v1 · Olive']);
  });

  it('keeps duplicate filenames distinguishable when a filter hides one', async () => {
    const twin = { ...report, id: 'z', doc_id: 'other', description: 'proofread' };
    const props = mount(project(), api({ documents: vi.fn(async () => [report, twin, final]) }));
    const filter = await screen.findByLabelText('Filter documents');
    expect(screen.getAllByText(/Same filename/)).toHaveLength(2);
    fireEvent.change(filter, { target: { value: 'proofread' } });
    expect(screen.getByText('Same filename · 2 of 2')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /Open report.pdf · 2 of 2/ }));
    expect(props.onOpenDoc).toHaveBeenCalledWith({ doc_id: 'other', file_name: 'report.pdf', projectId: 'p1' });
  });

  const uploads = Array.from({ length: 15 }, (_, i) => ({ ...mineFree, doc_id: `d${i}`, file_name: `Notes_${i}.pdf` }));
  const pick = async (label, search, text) => {
    fireEvent.click(await screen.findByLabelText(label));
    const box = screen.getByRole('searchbox', { name: search });
    fireEvent.change(box, { target: { value: text } });
    expect(within(screen.getByRole('listbox')).getAllByRole('option')).toHaveLength(1);
    fireEvent.keyDown(box, { key: 'Enter' });
  };

  it('files the selected document from a long library', async () => {
    const a = api({ myDocs: vi.fn(async () => uploads) });
    mount(project(), a);
    await pick('File a document into this project', 'Find a library document', 'notes 14');
    await waitFor(() => expect(a.fileDoc).toHaveBeenCalledWith('p1', 'd14'));
  });

  it('searches library versions and clears a previous file choice', async () => {
    const a = api({ myDocs: vi.fn(async () => uploads) });
    mount(project(), a);
    fireEvent.click(await screen.findByLabelText('More actions for report.pdf'));
    fireEvent.click(screen.getByText('Upload new version'));
    fireEvent.change(screen.getByLabelText('Choose a file for the new version of report.pdf'),
      { target: { files: [new File(['x'], 'old.pdf')] } });
    await pick('New version from my library', 'Find a library version', 'notes 13');
    fireEvent.click(screen.getByRole('button', { name: 'Upload' }));
    await waitFor(() => expect(a.versionFromLibrary).toHaveBeenCalledWith('p1', 'x', 'd13', ''));
    expect(a.uploadVersion).not.toHaveBeenCalled();
  });

  it('searches all merge targets even when the main list is filtered', async () => {
    const docs = uploads.map((d) => ({ ...final, id: d.doc_id, doc_id: d.doc_id, name: d.file_name }));
    const a = api({ documents: vi.fn(async () => [report, ...docs]) });
    mount(maintainer(), a);
    fireEvent.change(await screen.findByLabelText('Filter documents'), { target: { value: 'report.pdf' } });
    fireEvent.click(screen.getByLabelText('More actions for report.pdf'));
    fireEvent.click(screen.getByText('Mark as newer version of…'));
    await pick('Mark report.pdf as a newer version of', 'Find a document to replace', 'notes 12');
    expect(a.mergeDocuments).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }));
    await waitFor(() => expect(a.mergeDocuments).toHaveBeenCalledWith('p1', 'd12', 'x'));
  });

  it("refreshes an open history when another row's merge adds a version to it", async () => {
    const merged = { ...report, version: 3, versions_count: 3 };
    const v3 = { ...history[0], version: 3, doc_id: 'h3', file_name: 'report-final.pdf', origin: 'merge', origin_version: 1 };
    const a = api({
      documents: vi.fn().mockResolvedValueOnce([report, final]).mockResolvedValue([merged]),
      versions: vi.fn().mockResolvedValueOnce(history)
        .mockResolvedValue([v3, { ...history[0], is_current: false }, history[1]]),
    });
    mount(maintainer(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'History of report.pdf' }));
    await screen.findByTestId('version-2');
    expect(screen.queryByTestId('version-3')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'More actions for report-final.pdf' }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Mark as newer version of…' }));
    fireEvent.change(screen.getByLabelText('Mark report-final.pdf as a newer version of'), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Confirm merge' }));
    expect(await screen.findByTestId('version-3')).toBeTruthy();
    expect(a.versions).toHaveBeenCalledTimes(2);
    expect(within(screen.getByTestId('version-3')).getByText('current')).toBeTruthy();
  });

  it('a double tap on Confirm delete sends one request', async () => {
    let finish;
    const a = api({ deleteVersion: vi.fn(() => new Promise((r) => { finish = r; })) });
    mount(maintainer(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'History of report.pdf' }));
    fireEvent.click(within(await screen.findByTestId('version-1')).getByRole('button', { name: 'Delete v1' }));
    const confirm = screen.getByRole('button', { name: 'Confirm delete' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(a.deleteVersion).toHaveBeenCalledTimes(1);
    await act(async () => finish(null));
  });

  it('a double tap on Confirm remove sends one request', async () => {
    let finish;
    const a = api({ removeDocument: vi.fn(() => new Promise((r) => { finish = r; })) });
    mount(maintainer(), a);
    fireEvent.click(await screen.findByLabelText('Remove report.pdf from Q3'));
    const confirm = screen.getByRole('button', { name: 'Confirm remove' });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(a.removeDocument).toHaveBeenCalledTimes(1);
    await act(async () => finish(null));
  });

  it('asks before removing, naming the versions, then removes', async () => {
    const a = api();
    mount(maintainer(), a);
    fireEvent.click(await screen.findByLabelText('Remove report.pdf from Q3'));
    expect(screen.getByText(/Remove report\.pdf and its 2 versions from Q3\? If nobody else has it in their library, it is deleted/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove' }));
    await waitFor(() => expect(a.removeDocument).toHaveBeenCalledWith('p1', 'x'));
  });

  it('files one of my uploads through the name-match flow', async () => {
    const conflict = { error: 'name_exists', document: { id: 'x', name: 'report.pdf', version: 2 } };
    const a = api({ fileDoc: vi.fn().mockResolvedValueOnce({ conflict }).mockResolvedValueOnce({ filed: { document_id: 'x', version: 3 } }) });
    mount(project(), a);
    const select = await screen.findByLabelText('File a document into this project');
    fireEvent.change(select, { target: { value: 'd2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Add as new version' }));
    await waitFor(() => expect(a.fileDoc).toHaveBeenLastCalledWith('p1', 'd2', { asVersionOf: 'x' }));
  });

  it('has no file, upload or remove controls for a Reader', async () => {
    mount(project({ my_role: 'reader', can: can() }));
    await screen.findByText('report.pdf');
    expect(screen.queryByLabelText('File a document into this project')).toBeNull();
    expect(screen.queryByRole('button', { name: 'More actions for report.pdf' })).toBeNull();
    expect(screen.queryByLabelText('Remove report.pdf from Q3')).toBeNull();
  });

  it('shows the notice and asks the page to reload when the server refuses', async () => {
    const a = api({ removeDocument: vi.fn(async () => { throw new Error('Only Maintainers or Owners can do that.'); }) });
    const props = mount(maintainer(), a);
    fireEvent.click(await screen.findByLabelText('Remove report.pdf from Q3'));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm remove' }));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('Only Maintainers or Owners can do that.', 5000));
    expect(props.onRefused).toHaveBeenCalled();
  });

  it('admin non-member sees the members-only note instead of documents', async () => {
    const a = api();
    mount(project({ my_role: null, can: can() }), a);
    expect(await screen.findByText("Only members can see this project's documents.")).toBeTruthy();
    expect(a.documents).not.toHaveBeenCalled();
  });
});

describe('ProjectDocsTab while content is indexing', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.useFakeTimers(); });
  afterEach(() => vi.useRealTimers());

  const badge = () => screen.getByText('report.pdf').nextSibling.textContent;
  const flush = () => act(async () => {});
  const advance = (ms) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

  it('re-reads the list every 3 s until every row has settled, then stops', async () => {
    const documents = vi.fn()
      .mockResolvedValueOnce([{ ...report, state: 'stored', queued: true, queue_ahead: 1 }, final])
      .mockResolvedValueOnce([{ ...report, state: 'indexing', queued: true, queue_ahead: 0 }, final])
      .mockResolvedValue([report, final]);
    mount(project(), api({ documents }));
    await flush();
    expect(badge()).toBe('Waiting to index (1 ahead)');
    await advance(2999);
    expect(documents).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(documents).toHaveBeenCalledTimes(2);
    expect(badge()).toBe('Indexing');
    await advance(3000);
    expect(documents).toHaveBeenCalledTimes(3);
    expect(badge()).toBe('Indexed');
    await advance(30000);
    expect(documents).toHaveBeenCalledTimes(3);
  });

  it('polls only project rows while indexing', async () => {
    const a = api({ documents: vi.fn(async () => [{ ...report, state: 'indexing' }]) });
    mount(project(), a);
    await flush();
    await advance(3000);
    expect(a.documents).toHaveBeenCalledTimes(2);
    expect(a.myDocs).toHaveBeenCalledTimes(1);
  });

  it('never starts a read while the previous one is still out', async () => {
    let finish;
    const documents = vi.fn()
      .mockResolvedValueOnce([{ ...report, state: 'extracting' }])
      .mockImplementationOnce(() => new Promise((r) => { finish = r; }))
      .mockResolvedValue([report]);
    mount(project(), api({ documents }));
    await flush();
    await advance(3000);
    expect(documents).toHaveBeenCalledTimes(2);
    await advance(12000);
    expect(documents).toHaveBeenCalledTimes(2);
    await act(async () => finish([{ ...report, state: 'indexing' }]));
    await advance(3000);
    expect(documents).toHaveBeenCalledTimes(3);
    expect(badge()).toBe('Indexed');
  });

  it('keeps watching past ten minutes while documents still wait, every 15 s after the first 200 reads', async () => {
    let settled = false;
    const documents = vi.fn(async () => [settled ? report : { ...report, state: 'stored', queued: true, queue_ahead: 9 }]);
    mount(project(), api({ documents }));
    await flush();
    for (let i = 0; i < 200; i++) await advance(3000);
    expect(documents).toHaveBeenCalledTimes(201);
    await advance(14999);
    expect(documents).toHaveBeenCalledTimes(201);
    await advance(1);
    expect(documents).toHaveBeenCalledTimes(202);
    settled = true;
    await advance(15000);
    expect(documents).toHaveBeenCalledTimes(203);
    await advance(60000);
    expect(documents).toHaveBeenCalledTimes(203);
  });

  it('does not watch a document nothing will index', async () => {
    const documents = vi.fn(async () => [{ ...report, state: 'stored', queued: false }]);
    mount(project(), api({ documents }));
    await flush();
    await advance(30000);
    expect(documents).toHaveBeenCalledTimes(1);
    expect(badge()).toBe('Not indexed');
  });

  it('stops when the tab unmounts', async () => {
    const documents = vi.fn(async () => [{ ...report, state: 'extracting' }]);
    mount(project(), api({ documents }));
    await flush();
    await advance(3000);
    expect(documents).toHaveBeenCalledTimes(2);
    cleanup();
    await advance(30000);
    expect(documents).toHaveBeenCalledTimes(2);
  });
});

describe('ProjectDocsTab: a document that is not indexing', () => {
  beforeEach(() => vi.clearAllMocks());
  const failed = { ...report, state: 'failed', error_message: 'No text found — try Convert (OCR).' };

  it('says Failed with the reason, and Retry index queues it again and re-reads the list', async () => {
    const a = api({ documents: vi.fn().mockResolvedValueOnce([failed]).mockResolvedValue([{ ...report, state: 'stored', queued: true }]) });
    const props = mount(project(), a);
    const label = await screen.findByText('Failed');
    expect(label.title).toBe('No text found — try Convert (OCR).');
    fireEvent.click(screen.getByRole('button', { name: 'Retry indexing report.pdf' }));
    await waitFor(() => expect(a.reindex).toHaveBeenCalledWith('h2'));
    await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('report.pdf is queued for indexing.', 3000));
    expect(await screen.findByText('Waiting to index')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry indexing report.pdf' })).toBeNull();
  });

  it('offers Retry index for a document with no job, and none to a Reader or for a queued one', async () => {
    mount(project(), api({ documents: vi.fn(async () => [{ ...report, state: 'stored', queued: false }, { ...final, state: 'stored', queued: true }]) }));
    expect(await screen.findByRole('button', { name: 'Retry indexing report.pdf' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Retry indexing report-final.pdf' })).toBeNull();
    cleanup();
    mount(project({ my_role: 'reader', can: can() }), api({ documents: vi.fn(async () => [failed]) }));
    await screen.findByText('Failed');
    expect(screen.queryByRole('button', { name: /Retry indexing/ })).toBeNull();
  });

});

describe('ProjectDocsTab: bulk upload', () => {
  beforeEach(() => forgetBatches());
  const drop = (files) => ({ dataTransfer: { files, items: [], types: ['Files'] } });
  const bulkApi = (over = {}) => api({
    uploadPlan: vi.fn(async (_p, files) => ({ files: files.map((f) => ({ name: f.name, action: 'new', document: null,
      version: null, candidates: [], code: null, message: null })) })),
    uploadFile: vi.fn(async () => ({ result: 'created', document: { id: 'n', name: 'a.md', version: 1 } })),
    ...over,
  });

  it('shows Upload files, Upload folder and a drop target only to someone who can file', async () => {
    const a = bulkApi();
    mount(project({ my_role: 'reader', can: can() }), a);
    await screen.findByText('report.pdf');
    expect(screen.queryByRole('button', { name: 'Upload files' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload folder' })).toBeNull();
    fireEvent.drop(screen.getByRole('region', { name: 'Documents in Q3' }), drop([new File(['x'], 'a.md')]));
    await act(async () => {});
    expect(a.uploadPlan).not.toHaveBeenCalled();
  });

  it('offers both pickers to a Contributor; the folder one picks folders', async () => {
    mount(project(), bulkApi());
    expect(await screen.findByRole('button', { name: 'Upload files' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Upload folder' })).toBeTruthy();
    expect(screen.getByLabelText('Folder to upload').hasAttribute('webkitdirectory')).toBe(true);
    expect(screen.getByLabelText('Files to upload').multiple).toBe(true);
  });

  it('dropping files shows the plan, and Upload with nothing touched sends the defaults', async () => {
    const a = bulkApi();
    mount(project(), a);
    await screen.findByText('report.pdf');
    fireEvent.drop(screen.getByRole('region', { name: 'Documents in Q3' }), drop([new File(['# A'], 'a.md')]));
    expect(await screen.findByText('Upload to "Q3"')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Upload 1' }));
    await waitFor(() => expect(a.uploadFile).toHaveBeenCalled());
    expect(a.uploadFile.mock.calls[0][2]).toEqual({ on_match: 'version', on_older: 'leave' });
    expect(await screen.findByText('1 sent: 1 new.')).toBeTruthy();
  });

  it('picking files with the button plans them too', async () => {
    const a = bulkApi();
    mount(project(), a);
    await screen.findByText('report.pdf');
    fireEvent.change(screen.getByLabelText('Files to upload'), { target: { files: [new File(['# A'], 'a.md')] } });
    expect(await screen.findByText('Upload to "Q3"')).toBeTruthy();
    expect(a.uploadPlan.mock.calls[0][1][0].name).toBe('a.md');
  });

  it('re-reads the documents as files land', async () => {
    const a = bulkApi();
    const props = mount(project(), a);
    await screen.findByText('report.pdf');
    const before = a.documents.mock.calls.length;
    fireEvent.drop(screen.getByRole('region', { name: 'Documents in Q3' }), drop([new File(['# A'], 'a.md')]));
    fireEvent.click(await screen.findByRole('button', { name: 'Upload 1' }));
    await waitFor(() => expect(a.documents.mock.calls.length).toBeGreaterThan(before));
    expect(props.onChanged).toHaveBeenCalled();
  });

  describe('tags and descriptions (helper spec §5.4, §5.6)', () => {
    const tagged = { ...report, tags: ['finance', 'risk'], description: 'Yearly results.', generated: true, edited: false, describing: false };
    const plain = { ...final, tags: ['legal'], description: 'The signed contract.', generated: true, edited: false, describing: false };
    const untagged = { id: 'z', name: 'notes.md', version: 1, versions_count: 1, doc_id: 'h4', state: 'indexed', tags: [],
      description: null, generated: false, edited: false, describing: false };

    it('a tag chip filters the list to it, and again shows all', async () => {
      mount(project(), api({ documents: vi.fn(async () => [tagged, plain]) }));
      fireEvent.click(await screen.findByRole('button', { name: 'Show documents tagged finance' }));
      expect(screen.queryByText('report-final.pdf')).toBeNull();
      expect(screen.getByText('report.pdf')).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: 'Show documents tagged finance' }));
      expect(screen.getByText('report-final.pdf')).toBeTruthy();
    });

    it('the filter box matches names, tags and descriptions', async () => {
      mount(project(), api({ documents: vi.fn(async () => [tagged, plain]) }));
      const box = await screen.findByLabelText('Filter documents');
      fireEvent.change(box, { target: { value: 'contract' } });
      expect(screen.queryByText('report.pdf')).toBeNull();
      expect(screen.getByText('report-final.pdf')).toBeTruthy();
      fireEvent.change(box, { target: { value: 'RISK' } });
      expect(screen.getByText('report.pdf')).toBeTruthy();
      expect(screen.queryByText('report-final.pdf')).toBeNull();
      fireEvent.change(box, { target: { value: 'final' } });
      expect(screen.getByText('report-final.pdf')).toBeTruthy();
      fireEvent.change(box, { target: { value: 'nothing like it' } });
      expect(screen.getByText('No documents match.')).toBeTruthy();
    });

    it('"Write tags for N documents" shows only with the helper on and untagged indexed documents', async () => {
      const a = api({ documents: vi.fn(async () => [tagged, untagged]), helperOn: vi.fn(async () => true),
        describeMissing: vi.fn(async () => ({ queued: 1 })) });
      const props = mount(project(), a);
      fireEvent.click(await screen.findByRole('button', { name: 'Write tags for 1 document' }));
      await waitFor(() => expect(a.describeMissing).toHaveBeenCalledWith('p1'));
      await waitFor(() => expect(props.showToast).toHaveBeenCalledWith('Writing tags for 1 document.', 3000));
    });

    it('offers no "Write tags" when the helper is off, or to a Reader', async () => {
      mount(project(), api({ documents: vi.fn(async () => [untagged]), helperOn: vi.fn(async () => false) }));
      await screen.findByText('notes.md');
      expect(screen.queryByRole('button', { name: /Write tags for/ })).toBeNull();
      cleanup();
      mount(project({ my_role: 'reader', can: can() }), api({ documents: vi.fn(async () => [untagged]), helperOn: vi.fn(async () => true) }));
      await screen.findByText('notes.md');
      expect(screen.queryByRole('button', { name: /Write tags for/ })).toBeNull();
    });

    it("a Contributor's edit is saved for the project and the list read again", async () => {
      const a = api({ documents: vi.fn(async () => [tagged]), setDescribed: vi.fn(async () => tagged) });
      mount(project(), a);
      fireEvent.click(await screen.findByRole('button', { name: 'Edit tags and description of report.pdf' }));
      fireEvent.change(screen.getByLabelText('Tags for report.pdf'), { target: { value: 'audit' } });
      fireEvent.click(screen.getByRole('button', { name: 'Save' }));
      await waitFor(() => expect(a.setDescribed).toHaveBeenCalledWith('p1', 'x', { tags: ['audit'], description: 'Yearly results.' }));
      await waitFor(() => expect(a.documents).toHaveBeenCalledTimes(2));
    });

    it('Generate asks the helper for that document', async () => {
      const a = api({ documents: vi.fn(async () => [tagged]), helperOn: vi.fn(async () => true),
        describe: vi.fn(async () => ({ ...tagged, describing: true })) });
      mount(project(), a);
      fireEvent.click(await screen.findByRole('button', { name: 'Generate tags for report.pdf' }));
      await waitFor(() => expect(a.describe).toHaveBeenCalledWith('p1', 'x'));
    });

    it('keeps reading the list while a row is being described, and stops once it is done', async () => {
      vi.useFakeTimers({ shouldAdvanceTime: true });
      try {
        const documents = vi.fn()
          .mockResolvedValueOnce([{ ...untagged, describing: true }])
          .mockResolvedValue([{ ...untagged, describing: false, generated: true, tags: ['notes'] }]);
        mount(project(), api({ documents }));
        expect(await screen.findByText('Writing tags…')).toBeTruthy();
        await act(async () => { await vi.advanceTimersByTimeAsync(3100); });
        expect(await screen.findByRole('button', { name: 'Show documents tagged notes' })).toBeTruthy();
        const reads = documents.mock.calls.length;
        await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
        expect(documents.mock.calls.length).toBe(reads);
      } finally {
        vi.useRealTimers();
      }
    });
  });
});

describe('Project history controls', () => {
  afterEach(cleanup);
  it('renames the selected version and compares retained text on demand', async () => {
    const a = api({ renameDocument: vi.fn(), compare: vi.fn(async () => ({ lines: ['+added'] })) });
    mount(maintainer(), a);
    fireEvent.click(await screen.findByRole('button', { name: 'More actions for report.pdf' }));
    fireEvent.click(screen.getByText('Rename'));
    fireEvent.change(screen.getByLabelText('New file name'), { target: { value: 'copy.pdf' } });
    fireEvent.click(screen.getByText('Save name'));
    await waitFor(() => expect(a.renameDocument).toHaveBeenCalledWith('p1', 'x', 'copy.pdf', 2));
    fireEvent.click(screen.getByRole('button', { name: 'History of report.pdf' }));
    fireEvent.click(await screen.findByText('Compare text'));
    expect(await screen.findByText('+added')).toBeTruthy();
    expect(a.compare).toHaveBeenCalledWith('p1', 'x', 1, 2);
  });

  it('shows a missing version error without leaving the previous comparison visible', async () => {
    const compare = vi.fn().mockResolvedValueOnce({ lines: ['+added'] })
      .mockRejectedValueOnce(new Error('Version not found.'));
    mount(maintainer(), api({ compare }));
    fireEvent.click(await screen.findByRole('button', { name: 'History of report.pdf' }));
    fireEvent.click(await screen.findByText('Compare text'));
    expect(await screen.findByText('+added')).toBeTruthy();
    fireEvent.click(screen.getByText('Hide Compare text'));
    fireEvent.click(screen.getByText('Compare text'));
    expect(await screen.findByText('Version not found.')).toBeTruthy();
    expect(screen.queryByText('+added')).toBeNull();
  });

  it('loads history only on expansion and sends owner limits as bytes', async () => {
    const a = api({ history: vi.fn(async () => ({ reviews: [], snapshots: [], used_bytes: 0 })), savePolicy: vi.fn() });
    mount({ ...maintainer(), my_role: 'owner' }, a);
    expect(a.history).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Reviews, snapshots and storage'));
    fireEvent.change(await screen.findByLabelText('Storage (MiB)'), { target: { value: '2' } });
    fireEvent.click(screen.getByLabelText(/Require review/));
    fireEvent.click(screen.getByText('Save project settings'));
    await waitFor(() => expect(a.savePolicy).toHaveBeenCalledWith('p1', {
      max_bytes: 2097152, max_versions: null, review_required: true, prune_versions: false,
    }));
  });
});

describe('Snapshot recovery', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });
  const entries = { snapshots: [{ id: 's1', label: 'stable', count: 2, taken_at: '2026-12-12' }], reviews: [], used_bytes: 0 };
  it('requires confirmation before restoring a snapshot', async () => {
    const a = api({ history: vi.fn(async () => entries), restoreSnapshot: vi.fn(async () => ({ changed: 1 })) });
    mount(maintainer(), a);
    fireEvent.click(screen.getByText('Reviews, snapshots and storage'));
    const button = await screen.findByText('Restore snapshot');
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(button);
    expect(a.restoreSnapshot).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(a.restoreSnapshot).toHaveBeenCalledWith('p1', 's1'));
  });
  it('lets readers view the manifest without recovery or policy controls', async () => {
    mount(project({ my_role: 'reader', can: can() }), api({ history: vi.fn(async () => entries) }));
    fireEvent.click(screen.getByText('Reviews, snapshots and storage'));
    expect(await screen.findByText('View files')).toBeTruthy();
    expect(screen.queryByText('Restore snapshot')).toBeNull();
    expect(screen.queryByText(/Automatically remove/)).toBeNull();
  });
  it('requires confirmation before enabling automatic removal', async () => {
    const a = api({ history: vi.fn(async () => entries), savePolicy: vi.fn() });
    mount({ ...maintainer(), my_role: 'owner' }, a);
    fireEvent.click(screen.getByText('Reviews, snapshots and storage'));
    fireEvent.change(await screen.findByLabelText('Versions per file'), { target: { value: '3' } });
    fireEvent.click(screen.getByLabelText(/Automatically remove/));
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByText('Save project settings'));
    expect(a.savePolicy).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Save project settings'));
    await waitFor(() => expect(a.savePolicy).toHaveBeenCalledWith('p1', expect.objectContaining({
      max_versions: 3, prune_versions: true,
    })));
  });
});
