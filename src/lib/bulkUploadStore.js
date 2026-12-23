/**
 * One bulk upload per project, kept outside React (bulk upload spec, phase 2, "What the browser does"). A project
 * page shows one tab at a time and opening a document leaves it, so a batch held in the tab's own state would lose
 * its progress the moment someone looked elsewhere, while its requests went on unseen. Here the batch carries on,
 * and the tab shows it again when it comes back.
 *
 * Phases: idle → types (one switch per file type, when the pick has more than one) → reading (hashing, one file at a
 * time) → planned (the server's answer, one choice per row) → sending (two files at a time) → done. A row's status
 * while sending: waiting | sending | done | failed | stopped.
 */
import { collect, defaultChoice, markRepeats, requestFor, startingTypes, typeGroups, typeOf } from './uploadBatch';
import { canHash, digestFile, readHead } from './fileDigest';

const IN_FLIGHT = 2;
const LANDED_EVERY_MS = 1000;
export const SIGNED_OUT = 'You were signed out. Sign in, then drop the files again: what was sent is safe.';
export const ACCESS_LOST = 'You can no longer add documents to this project.';

// `describe`: the panel's "Write tags and descriptions" tick (helper spec §5.3), on for every new batch.
const IDLE = Object.freeze({ phase: 'idle', types: [], offTypes: [], rows: [], leftOut: 0, hashed: true, progress: null,
  summary: null, error: null, missing: [], describe: true });

// The file types switched off last time, for every project in this browser. Storage can be blocked or hold anything.
const OFF_KEY = 'neural-pdf-uploadTypesOff';
function rememberedOff() {
  try {
    const ids = JSON.parse(localStorage.getItem(OFF_KEY));
    return Array.isArray(ids) ? ids : [];
  } catch {
    return [];
  }
}
function rememberOff(types) {
  const elsewhere = rememberedOff().filter((id) => !types.some((t) => t.id === id)); // not in this pick: left as it was
  try {
    localStorage.setItem(OFF_KEY, JSON.stringify([...elsewhere, ...types.filter((t) => !t.on).map((t) => t.id)]));
  } catch { /* a blocked store: the switches still work for this pick */ }
}

// The person can no longer upload here: signed out, their role lowered, removed from the project (a 404 on a row
// that named no document; one that named a document may just have lost that document), or the capability revoked.
function losesAccess(err, fields) {
  if (err.status === 401) return true;
  if (err.status === 403) return err.code === 'insufficient_role' || err.code === 'missing_capability';
  return err.status === 404 && !fields?.document_id;
}

function summarize(rows) {
  const results = rows.filter((r) => r.status === 'done').map((r) => r.answer?.result);
  const count = (...names) => results.filter((x) => names.includes(x)).length;
  return {
    sent: results.length - count('moved'), ...(count('moved') && { moved: count('moved') }), created: count('created'), versions: count('version'), restored: count('restored'),
    unchanged: count('unchanged'), notFiled: count('skipped', 'left_older', 'ambiguous'),
    failed: rows.filter((r) => r.status === 'failed').length, stopped: rows.filter((r) => r.status === 'stopped').length,
  };
}

const askBeforeLeaving = (e) => { e.preventDefault(); e.returnValue = ''; };

function createBatch(projectId) {
  let state = IDLE;
  let api = null;
  let onLanded = null;
  let generation = 0; // a newer pick or a reset makes an older pick's late answers stale
  let pickedNow = null; // { files, documents, canMove }: the whole pick, off types included, for going back to them
  let queue = [];
  let inFlight = 0;
  let halted = false;
  let landTimer = null;
  let lastLanded = 0;
  const listeners = new Set();

  const set = (patch) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const setRow = (i, patch) => set({ rows: state.rows.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const stopWaiting = () => set({ rows: state.rows.map((r) => (r.status === 'waiting' ? { ...r, status: 'stopped' } : r)) });

  const callLanded = () => {
    lastLanded = Date.now();
    onLanded?.();
  };
  const landed = () => {
    if (landTimer) return; // a re-read is already due
    landTimer = setTimeout(() => { landTimer = null; callLanded(); },
      Math.max(0, lastLanded + LANDED_EVERY_MS - Date.now()));
  };

  const finish = () => {
    if (inFlight || queue.length) return;
    clearTimeout(landTimer);
    landTimer = null;
    window.removeEventListener('beforeunload', askBeforeLeaving);
    set({ phase: 'done', summary: summarize(state.rows),
      rows: state.rows.map(row => row.status === 'failed' ? row : { ...row, file: null }) });
    callLanded();
  };

  const haltForAccess = (err) => {
    if (halted && state.error) return; // once
    halted = true;
    queue = [];
    stopWaiting();
    set({ error: err.status === 401 ? SIGNED_OUT : ACCESS_LOST });
  };

  async function send(i) {
    const row = state.rows[i];
    const fields = requestFor(row, row.choice);
    setRow(i, { status: 'sending', percent: 0, error: null });
    try {
      // A cleared tick goes with every file; a ticked one adds nothing (the server's default is on).
      if (row.choice === 'move') {
        const doc = row.moveFrom;
        await api.renameDocument(projectId, doc.id, row.path, doc.version, doc.name);
        setRow(i, { status: 'done', percent: 100, answer: { result: 'moved' } });
        landed();
        return;
      }
      const answer = await api.uploadFile(projectId, row.file, state.describe ? fields : { ...fields, describe: false }, {
        onProgress: (percent) => { if (state.rows[i].percent !== percent) setRow(i, { percent }); },
      });
      setRow(i, { status: 'done', percent: 100, answer });
      landed();
    } catch (err) {
      if (losesAccess(err, fields)) {
        setRow(i, { status: 'stopped' });
        haltForAccess(err);
      } else {
        setRow(i, { status: 'failed', error: err.message });
      }
    }
  }

  // Hash the files whose type is on, one at a time, and ask the server what each would become.
  async function planPick(mine) {
    const { files: all, documents, canMove, cache, limit } = pickedNow;
    const { types } = state;
    const enabled = new Set(types.filter(t => t.on).map(t => t.id));
    const files = all.filter(f => enabled.has(typeOf(f.name)));
    if (limit && files.length > limit) {
      const error = `At most ${limit} files can be uploaded at once. Upload them in smaller groups.`;
      if (types.length === 1) pickedNow = null;
      set(types.length > 1 ? { phase: 'types', error } : { ...IDLE, error });
      return;
    }
    set({ phase: 'reading', error: null, rows: [], missing: [], hashed: canHash(), progress: { done: 0, total: files.length },
      offTypes: types.filter((t) => !t.on).map(({ label, count }) => ({ label, count })) });
    const digests = [];
    for (const f of files) { // one at a time: memory holds one file
      if (!cache.has(f.file)) cache.set(f.file, await digestFile(f.file));
      digests.push(cache.get(f.file));
      if (mine !== generation) return;
      set({ progress: { done: digests.length, total: files.length } });
    }
    if (!files.length) {
      set({ phase: 'planned', progress: null });
      return;
    }
    let plan;
    try {
      plan = await api.uploadPlan(projectId, files.map((f, i) => ({
        ...(f.path.includes('/') && { relative_path: f.path }),
        name: f.name, size: f.file.size, sha256: digests[i].sha256, head: digests[i].head })));
    } catch (err) {
      if (mine !== generation) return;
      if (types.length === 1) pickedNow = null;
      // Too many files, for one: with types to choose from, the person can switch some off and go on.
      set(types.length > 1 ? { phase: 'types', progress: null, error: err.message } : { ...IDLE, error: err.message });
      return;
    }
    if (mine !== generation) return;
    // Against the whole pick: a file of an off type is in the folder, so it isn't missing from it.
    const picked = new Set(all.map(f => f.path));
    const roots = new Set(all.filter(f => f.path.includes('/')).map(f => f.path.split('/')[0]));
    const missing = documents.filter(d => d.name.includes('/') && roots.has(d.name.split('/')[0]) && !picked.has(d.name));
    const rows = markRepeats(plan.files.map((answer, i) => {
      const { file, path } = files[i];
      const relativePath = path.includes('/') ? path : null;
      const hash = digests[i].sha256;
      const candidates = canMove && relativePath && hash && answer.action === 'new'
        ? documents.filter(d => d.doc_id === hash && !picked.has(d.name)
          && d.name.split('.').pop().toLowerCase() === path.split('.').pop().toLowerCase()) : [];
      const moveFrom = candidates.length === 1 && digests.filter(d => d.sha256 === hash).length === 1
        ? candidates[0] : null;
      return { ...answer, path, relativePath, moveFrom, size: file.size, file, status: null };
    }));
    set({ phase: 'planned', progress: null, missing, rows: rows.map((r) => ({ ...r, choice: defaultChoice(r) })) });
  }

  function pump() {
    while (inFlight < IN_FLIGHT && queue.length && !halted) {
      const i = queue.shift();
      inFlight += 1;
      send(i).finally(() => { inFlight -= 1; pump(); finish(); });
    }
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    configure(next) {
      api = next.api;
      onLanded = next.onLanded;
    },

    /** @param {Array<{file: File, path: string}>} items from folderDrop */
    async pick(items, documents = [], canMove = false, limit) {
      if (state.phase === 'sending' || state.phase === 'reading') return;
      const mine = ++generation;
      const { files, leftOut } = await collect(items, { readHead });
      if (mine !== generation) return;
      pickedNow = { files, documents, canMove, limit, cache: new Map() };
      const types = startingTypes(typeGroups(files), rememberedOff());
      if (types.length > 1) {
        set({ ...IDLE, phase: 'types', leftOut, types });
        return;
      }
      set({ ...IDLE, leftOut, types });
      await planPick(mine);
    },

    setType(id, on) {
      if (state.phase === 'types') set({ error: null, types: state.types.map((t) => (t.id === id ? { ...t, on: !!on } : t)) });
    },

    setAllTypes(on) {
      if (state.phase === 'types') set({ error: null, types: state.types.map((t) => ({ ...t, on: !!on })) });
    },

    /** Go on with the types that are on, and start with the same ones off next time. */
    async continueTypes() {
      if (state.phase !== 'types' || !state.types.some((t) => t.on)) return;
      rememberOff(state.types);
      await planPick(++generation);
    },

    /** From the list back to the switches, with the same pick. */
    changeTypes() {
      if (state.phase === 'planned' && state.types.length > 1) set({ phase: 'types', rows: [], missing: [], offTypes: [] });
    },

    choose(i, choice) {
      if (state.phase === 'planned') setRow(i, { choice });
    },

    /** The "Write tags and descriptions" tick, for the files of this batch. */
    setDescribe(on) {
      if (state.phase === 'planned') set({ describe: !!on });
    },

    start() {
      if (state.phase !== 'planned') return;
      queue = state.rows.map((r, i) => (requestFor(r, r.choice) ? i : -1)).filter((i) => i >= 0);
      if (!queue.length) return;
      pickedNow = null;
      halted = false;
      set({ phase: 'sending', error: null, summary: null,
        rows: state.rows.map((r, i) => (queue.includes(i) ? { ...r, status: 'waiting' } : r)) });
      window.addEventListener('beforeunload', askBeforeLeaving);
      pump();
    },

    /** The files in flight finish; nothing more starts. */
    stop() {
      if (state.phase !== 'sending') return;
      halted = true;
      queue = [];
      stopWaiting();
      finish();
    },

    retry(i) {
      if (state.rows[i]?.status !== 'failed') return;
      halted = false;
      queue.push(i);
      setRow(i, { status: 'waiting', error: null });
      if (state.phase !== 'sending') {
        set({ phase: 'sending', error: null });
        window.addEventListener('beforeunload', askBeforeLeaving);
      }
      pump();
    },

    reset() {
      if (state.phase === 'sending') return;
      generation += 1;
      pickedNow = null;
      set(IDLE);
    },
  };
}

const batches = new Map();

export function batchFor(projectId) {
  if (!batches.has(projectId)) batches.set(projectId, createBatch(projectId));
  return batches.get(projectId);
}

/** Tests only: forget every batch. */
export function forgetBatches() {
  batches.clear();
}
