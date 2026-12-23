import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import { useBulkUpload } from './useBulkUpload';
import { forgetBatches } from '../lib/bulkUploadStore';

const item = (path, data = path) => ({ file: new File([data], path.split('/').pop()), path });
const planRow = (name, action = 'new', over = {}) => ({ name, action, document: null, version: null, candidates: [],
  code: null, message: null, ...over });
const doc = { id: 'd1', name: 'setup.pdf', version: 2 };

// uploadFile calls wait until the test settles them, so the test controls what is in flight.
function fakeApi(planFiles) {
  const pending = [];
  const api = {
    uploadPlan: vi.fn(async (_pid, files) => ({ files: planFiles ?? files.map((f) => planRow(f.name)) })),
    uploadFile: vi.fn((_pid, file, fields, opts) => new Promise((resolve, reject) => {
      pending.push({ file, fields, opts, resolve, reject });
    })),
  };
  return { api, pending };
}

async function picked(api, items, ...rest) {
  const hook = renderHook(() => useBulkUpload({ api, projectId: 'p1', onLanded: vi.fn() }));
  await act(async () => { await hook.result.current.pick(items, ...rest); });
  return hook;
}

// Picks, and goes past the file-type switches when the pick has more than one type.
async function planned(api, items, onLanded = vi.fn()) {
  const hook = renderHook(() => useBulkUpload({ api, projectId: 'p1', onLanded }));
  await act(async () => { await hook.result.current.pick(items); });
  if (hook.result.current.phase === 'types') await act(async () => { await hook.result.current.continueTypes(); });
  return hook;
}

const flush = () => act(async () => { await Promise.resolve(); });

describe('useBulkUpload', () => {
  beforeEach(() => { forgetBatches(); localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('reads, plans and gives every row its default with nothing touched', async () => {
    const { api } = fakeApi([planRow('a.md'), planRow('setup.pdf', 'version', { document: doc, version: 3 }),
      planRow('old.pdf', 'older_version', { document: doc, version: 1 })]);
    const { result } = await planned(api, [item('h/setup.pdf', '%PDF-1'), item('h/a.md', 'a.md'), item('h/old.pdf', '%PDF-2')]);
    expect(result.current.phase).toBe('planned');
    const sent = api.uploadPlan.mock.calls[0][1];
    expect(sent.map((f) => f.name)).toEqual(['a.md', 'old.pdf', 'setup.pdf']); // path order
    expect(sent[0]).toEqual({ relative_path: 'h/a.md', name: 'a.md', size: 4, sha256: expect.stringMatching(/^[0-9a-f]{64}$/), head: 'YS5tZA==' });
    expect(result.current.rows.map((r) => r.choice)).toEqual(['add', 'version', 'leave']);
    expect(result.current.hashed).toBe(true);
  });

  it('counts left-out files without sending them to the plan', async () => {
    const { api } = fakeApi();
    const { result } = await planned(api, [item('a.md'), item('b.docx'), item('.git/x')]);
    expect(result.current.leftOut).toBe(1);
    expect(api.uploadPlan.mock.calls[0][1]).toHaveLength(1);
  });

  it('keeps the same filename under different folders', async () => {
    const { api } = fakeApi([planRow('README.md'), planRow('README.md')]);
    const { result } = await planned(api, [item('a/README.md'), item('b/README.md')]);
    expect(result.current.rows.map((r) => [r.path, !!r.repeat, r.choice])).toEqual([
      ['a/README.md', false, 'add'], ['b/README.md', false, 'add']]);
  });

  it('moves a unique matching upload only when explicitly chosen, keeping its history', async () => {
    const { api } = fakeApi();
    api.renameDocument = vi.fn(async () => null);
    const files = [item('course/unit/lesson.md', 'same')];
    const { result } = await planned(api, files);
    const hash = api.uploadPlan.mock.calls[0][1][0].sha256;
    await act(async () => result.current.pick(files, [
      { id: 'old', name: 'lesson.md', version: 2, doc_id: hash },
      { id: 'missing', name: 'course/old.md' },
    ], true));
    expect(result.current.missing.map(d => d.id)).toEqual(['missing']);
    expect(result.current.rows[0].choice).toBe('copy');
    act(() => result.current.choose(0, 'move'));
    await act(async () => result.current.start());
    expect(api.renameDocument).toHaveBeenCalledWith('p1', 'old', 'course/unit/lesson.md', 2, 'lesson.md');
    expect(api.uploadFile).not.toHaveBeenCalled();
  });

  it('sends each per-file choice in the request', async () => {
    const { api, pending } = fakeApi([planRow('setup.pdf', 'version', { document: doc, version: 3 })]);
    const { result } = await planned(api, [item('setup.pdf', '%PDF-1')]);
    act(() => result.current.choose(0, 'separate'));
    act(() => result.current.start());
    expect(pending[0].fields).toEqual({ on_match: 'separate', on_older: 'leave' });
  });

  it('writes tags by default; a cleared tick sends describe=false with every file, and a new pick ticks it again', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, [item('a.md'), item('b.md')]);
    expect(result.current.describe).toBe(true);
    act(() => result.current.setDescribe(false));
    expect(result.current.describe).toBe(false);
    act(() => result.current.start());
    expect(pending.map((p) => p.fields.describe)).toEqual([false, false]);
    pending.forEach((p) => p.resolve({ result: 'created' }));
    await flush();
    act(() => result.current.reset());
    await act(async () => { await result.current.pick([item('c.md')]); });
    expect(result.current.describe).toBe(true);
    act(() => result.current.start());
    expect(pending[2].fields).toEqual({ on_match: 'version', on_older: 'leave' });     // the server's default: on
  });

  it('has at most two files in flight', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, ['a', 'b', 'c', 'd', 'e'].map((n) => item(`${n}.md`)));
    act(() => result.current.start());
    expect(pending).toHaveLength(2);
    await act(async () => { pending[0].resolve({ result: 'created' }); });
    expect(pending).toHaveLength(3);
    expect(result.current.rows.filter((r) => r.status === 'sending')).toHaveLength(2);
  });

  it('Stop lets the two in flight finish and starts no more', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, ['a', 'b', 'c', 'd'].map((n) => item(`${n}.md`)));
    act(() => result.current.start());
    act(() => result.current.stop());
    expect(result.current.rows.map((r) => r.status)).toEqual(['sending', 'sending', 'stopped', 'stopped']);
    await act(async () => { pending[0].resolve({ result: 'created' }); pending[1].resolve({ result: 'created' }); });
    expect(pending).toHaveLength(2);
    expect(result.current.phase).toBe('done');
    expect(result.current.summary).toMatchObject({ sent: 2, created: 2, stopped: 2, failed: 0 });
  });

  it('keeps a failed row with the server sentence, and Try again re-sends only that row', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, [item('a.md'), item('b.md')]);
    act(() => result.current.start());
    await act(async () => {
      pending[0].reject(Object.assign(new Error('Unsupported file type.'), { status: 415, code: 'unsupported_type' }));
      pending[1].resolve({ result: 'created' });
    });
    expect(result.current.rows[0]).toMatchObject({ status: 'failed', error: 'Unsupported file type.' });
    expect(result.current.phase).toBe('done');
    act(() => result.current.retry(0));
    expect(pending).toHaveLength(3);
    expect(pending[2].file.name).toBe('a.md');
    await act(async () => { pending[2].resolve({ result: 'created' }); });
    expect(result.current.summary).toMatchObject({ sent: 2, failed: 0 });
  });

  it('a lost role stops the batch once and leaves the rest stopped', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, ['a', 'b', 'c', 'd', 'e'].map((n) => item(`${n}.md`)));
    act(() => result.current.start());
    const lost = () => Object.assign(new Error('Only Contributors…'), { status: 403, code: 'insufficient_role' });
    await act(async () => { pending[0].reject(lost()); });
    expect(result.current.error).toBe('You can no longer add documents to this project.');
    await act(async () => { pending[1].reject(lost()); });
    expect(pending).toHaveLength(2);
    expect(result.current.rows.map((r) => r.status)).toEqual(['stopped', 'stopped', 'stopped', 'stopped', 'stopped']);
    expect(result.current.phase).toBe('done');
  });

  it('a 401 stops the batch with the signed-out sentence', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, [item('a.md'), item('b.md'), item('c.md')]);
    act(() => result.current.start());
    await act(async () => { pending[0].reject(Object.assign(new Error('x'), { status: 401 })); });
    expect(result.current.error).toBe('You were signed out. Sign in, then drop the files again: what was sent is safe.');
  });

  it('a missing document named by document_id fails that row only', async () => {
    const { api, pending } = fakeApi([planRow('README.md', 'ambiguous', { candidates: [
      { id: 'c1', version: 1, added_by: null, added_at: null }] }), planRow('b.md')]);
    const { result } = await planned(api, [item('README.md'), item('b.md')]);
    act(() => result.current.choose(0, 'doc:c1'));
    act(() => result.current.start());
    await act(async () => { pending[0].reject(Object.assign(new Error('gone'), { status: 404, code: 'not_found' })); });
    expect(result.current.error).toBe(null);
    expect(result.current.rows[0].status).toBe('failed');
    expect(pending).toHaveLength(2);
  });

  it("row shows the server's result, not the plan's", async () => {
    const { api, pending } = fakeApi([planRow('report.pdf')]);
    const { result } = await planned(api, [item('report.pdf', '%PDF-1')]);
    act(() => result.current.start());
    await act(async () => { pending[0].resolve({ result: 'version', document: { id: 'x', name: 'report.pdf', version: 2 } }); });
    expect(result.current.rows[0].answer.result).toBe('version');
    expect(result.current.summary).toMatchObject({ sent: 1, created: 0, versions: 1 });
  });

  it('shows progress while a file is sent', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, [item('a.md')]);
    act(() => result.current.start());
    act(() => pending[0].opts.onProgress(64));
    expect(result.current.rows[0].percent).toBe(64);
  });

  it('re-reads the list at most once a second while files land, and once at the end', async () => {
    const onLanded = vi.fn();
    const { api, pending } = fakeApi();
    const { result } = await planned(api, ['a', 'b', 'c', 'd'].map((n) => item(`${n}.md`)), onLanded);
    vi.useFakeTimers();
    act(() => result.current.start());
    await act(async () => { pending[0].resolve({ result: 'created' }); pending[1].resolve({ result: 'created' }); });
    await act(async () => { pending[2].resolve({ result: 'created' }); });
    expect(onLanded).toHaveBeenCalledTimes(0);
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(onLanded).toHaveBeenCalledTimes(1);
    await act(async () => { pending[3].resolve({ result: 'created' }); });
    expect(onLanded).toHaveBeenCalledTimes(2); // the end: at once, not after the second
    await act(async () => { vi.advanceTimersByTime(5000); });
    expect(onLanded).toHaveBeenCalledTimes(2);
  });

  it('without hashing, says so and sends no hash', async () => {
    vi.stubGlobal('crypto', {});
    const { api } = fakeApi();
    const { result } = await planned(api, [item('a.md')]);
    expect(result.current.hashed).toBe(false);
    expect(api.uploadPlan.mock.calls[0][1][0].sha256).toBe(null);
  });

  it('a refused plan keeps its sentence and nothing is sent', async () => {
    const api = { uploadPlan: vi.fn(async () => { throw new Error('At most 2 files.'); }), uploadFile: vi.fn() };
    const { result } = await planned(api, [item('a.md'), item('b.md'), item('c.md')]);
    expect(result.current).toMatchObject({ phase: 'idle', error: 'At most 2 files.' });
    expect(api.uploadFile).not.toHaveBeenCalled();
  });

  it('survives the tab being closed and opened again', async () => {
    const { api, pending } = fakeApi();
    const first = await planned(api, [item('a.md'), item('b.md'), item('c.md')]);
    act(() => first.result.current.start());
    first.unmount();
    await act(async () => { pending[0].resolve({ result: 'created' }); });
    const again = renderHook(() => useBulkUpload({ api, projectId: 'p1', onLanded: vi.fn() }));
    expect(again.result.current.phase).toBe('sending');
    expect(again.result.current.rows.map((r) => r.status)).toEqual(['done', 'sending', 'sending']);
    await flush();
  });

  it('asks before the page is left while files are in flight', async () => {
    const { api, pending } = fakeApi();
    const { result } = await planned(api, [item('a.md')]);
    act(() => result.current.start());
    const e = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(e);
    expect(e.defaultPrevented).toBe(true);
    await act(async () => { pending[0].resolve({ result: 'created' }); });
    const later = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });

  it('Cancel and Dismiss go back to the start', async () => {
    const { api } = fakeApi();
    const { result } = await planned(api, [item('a.md')]);
    act(() => result.current.reset());
    expect(result.current).toMatchObject({ phase: 'idle', rows: [], error: null });
  });

  it('waits for nothing when no file can be uploaded', async () => {
    const { api } = fakeApi();
    const { result } = await planned(api, [item('video.mov')]);
    expect(result.current).toMatchObject({ phase: 'planned', rows: [], leftOut: 1 });
    expect(api.uploadPlan).not.toHaveBeenCalled();
    await waitFor(() => expect(result.current.phase).toBe('planned'));
  });

  describe('file-type switches', () => {
    const mixed = () => [item('c/a.md'), item('c/b.py'), item('c/d.py'), item('c/e.pdf', '%PDF-1')];
    const state = (r) => r.current.types.map((t) => [t.label, t.count, t.on]);

    it('checks the project limit before reading and caches each enabled file across changes', async () => {
      const { api } = fakeApi();
      const files = mixed();
      const read = vi.spyOn(files[0].file, 'slice');
      const { result } = await picked(api, files, [], false, 3);
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.error).toContain('At most 3');
      expect(read).not.toHaveBeenCalled();
      act(() => result.current.setType('python', false));
      await act(async () => { await result.current.continueTypes(); });
      act(() => result.current.changeTypes());
      await act(async () => { await result.current.continueTypes(); });
      expect(read).toHaveBeenCalledTimes(1);
      expect(api.uploadPlan).toHaveBeenCalledTimes(2);
    });

    it('asks which types before anything is hashed or named to the server', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      expect(result.current.phase).toBe('types');
      expect(state(result)).toEqual([['PDF', 1, true], ['Markdown', 1, true], ['Python', 2, true]]);
      expect(api.uploadPlan).not.toHaveBeenCalled();
    });

    it('skips the step when the pick has one type', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, [item('a.md'), item('b.markdown')]);
      expect(result.current.phase).toBe('planned');
      expect(result.current.offTypes).toEqual([]);
    });

    it('sends only the types left on, and says what was left out', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      act(() => result.current.setType('python', false));
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.phase).toBe('planned');
      expect(api.uploadPlan.mock.calls[0][1].map((f) => f.name)).toEqual(['a.md', 'e.pdf']);
      expect(result.current.rows.map((r) => r.path)).toEqual(['c/a.md', 'c/e.pdf']);
      expect(result.current.offTypes).toEqual([{ label: 'Python', count: 2 }]);
    });

    it('goes back to the switches with the same pick, and plans again', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      act(() => result.current.setType('python', false));
      await act(async () => { await result.current.continueTypes(); });
      act(() => result.current.changeTypes());
      expect(result.current.phase).toBe('types');
      expect(state(result)[2]).toEqual(['Python', 2, false]);
      act(() => result.current.setAllTypes(true));
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.rows).toHaveLength(4);
      expect(result.current.offTypes).toEqual([]);
    });

    it('does nothing with every type off', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      act(() => result.current.setAllTypes(false));
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.phase).toBe('types');
      expect(api.uploadPlan).not.toHaveBeenCalled();
    });

    it('remembers off types for the next pick, in any project', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      act(() => result.current.setType('python', false));
      await act(async () => { await result.current.continueTypes(); });
      const other = renderHook(() => useBulkUpload({ api, projectId: 'p2', onLanded: vi.fn() }));
      await act(async () => { await other.result.current.pick([item('x.md'), item('y.py'), item('z.sql')]); });
      expect(state(other.result)).toEqual([['Markdown', 1, true], ['Python', 1, false], ['SQL', 1, true]]);
      act(() => other.result.current.setType('python', true));
      await act(async () => { await other.result.current.continueTypes(); });
      await act(async () => { await other.result.current.pick([item('x.md'), item('y.py')]); });
      expect(state(other.result)[1]).toEqual(['Python', 1, true]);
    });

    it('works with broken or blocked browser storage', async () => {
      localStorage.setItem('neural-pdf-uploadTypesOff', '{"not":"a list"}');
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      expect(state(result).every(([, , on]) => on)).toBe(true);
    });

    it('returns to the switches with the message when the server refuses the plan', async () => {
      const { api } = fakeApi();
      api.uploadPlan.mockRejectedValueOnce(new Error('At most 200 files can be uploaded at once.'));
      const { result } = await picked(api, mixed());
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.phase).toBe('types');
      expect(result.current.error).toBe('At most 200 files can be uploaded at once.');
      act(() => result.current.setType('python', false));
      expect(result.current.error).toBeNull();
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.rows).toHaveLength(2);
    });

    it('does not report a file of an off type as missing from the folder', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed(), [
        { id: '1', name: 'c/b.py' }, { id: '2', name: 'c/gone.md' }]);
      act(() => result.current.setType('python', false));
      await act(async () => { await result.current.continueTypes(); });
      expect(result.current.missing.map((d) => d.name)).toEqual(['c/gone.md']);
    });

    it('a new pick replaces the one waiting at the switches', async () => {
      const { api } = fakeApi();
      const { result } = await picked(api, mixed());
      await act(async () => { await result.current.pick([item('only.md')]); });
      expect(result.current.phase).toBe('planned');
      expect(result.current.rows.map((r) => r.name)).toEqual(['only.md']);
    });
  });
});
