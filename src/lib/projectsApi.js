/**
 * One function per A0 call: projects, members, activity, the people lookup,
 * per-document shares, the admin project list, and a project's documents and
 * their versions (V1). Each resolves to parsed
 * JSON (null for a 204) or throws an Error whose message is the notice to
 * show (apiErrors.js) — never a raw "HTTP nnn".
 */
import { apiFetch, apiUpload } from '../utils/apiFetch';
import { describeRefusal, noticeFor, PROJECT_NOT_FOUND } from './apiErrors';

const enc = encodeURIComponent;

export function projectsApi(host, port) {
  const notice = { serverNotFound: true, notFound: PROJECT_NOT_FOUND };
  const call = async (path, { method = 'GET', body, signal } = {}) => {
    const opts = { method };
    if (signal) opts.signal = signal;
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    const res = await apiFetch(host, port, path, opts);
    if (!res.ok) throw new Error(await describeRefusal(res, notice));
    return res.status === 204 ? null : res.json();
  };
  const readFile = async (id, signal, maxBytes) => {
    const response = await apiFetch(host, port, `/v1/docs/${enc(id)}/file`, { signal });
    if (!response.ok) throw new Error(await describeRefusal(response));
    if (maxBytes === undefined || !response.body) return response.blob();
    const reader = response.body.getReader();
    const chunks = [];
    let remaining = maxBytes;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return new Blob(chunks);
      remaining -= value.byteLength;
      if (remaining < 0) {
        await reader.cancel();
        throw new RangeError('File exceeds selection budget');
      }
      chunks.push(value);
    }
  };
  const project = (id) => `/v1/projects/${enc(id)}`;
  const history = (id) => `${project(id)}/history`;
  // Multipart: no Content-Type header, so the browser sets the boundary.
  const upload = async (path, file, note) => {
    const form = new FormData();
    form.append('file', file, file.name);
    if (note) form.append('note', note);
    const res = await apiFetch(host, port, path, { method: 'POST', body: form });
    if (!res.ok) throw new Error(await describeRefusal(res, notice));
    return res.json();
  };
  // Filing (V1 spec §4.2): a name or bytes the project already has is a
  // question for the person, not an error — returned as { conflict }.
  const FILING_CONFLICTS = new Set(['name_exists', 'older_version']);
  const fileInto = async (projectId, contentId, choice) => {
    const query = choice?.asVersionOf ? `?as_version_of=${enc(choice.asVersionOf)}`
      : choice?.keepBoth ? '?keep_both=true' : '';
    const res = await apiFetch(host, port, `${project(projectId)}/docs/${enc(contentId)}${query}`, { method: 'PUT' });
    if (!res.ok) {
      let detail = null;
      try {
        detail = (await res.json())?.detail ?? null;
      } catch {
        // non-JSON body — fall back to the status
      }
      if (res.status === 409 && FILING_CONFLICTS.has(detail?.error)) return { conflict: detail };
      throw new Error(noticeFor(res.status, detail, notice));
    }
    return { filed: res.status === 204 ? null : await res.json() };
  };
  // Bulk upload: one file stored and filed (the server decides again from the project as it is). A refusal
  // throws an Error carrying the server's sentence, its status and its code, so the batch can tell "you lost
  // access" from "this file was refused".
  const uploadFile = async (projectId, file, fields, opts) => {
    const form = new FormData();
    form.append('file', file, file.name);
    for (const key of ['on_match', 'on_older', 'document_id', 'relative_path']) {
      if (fields?.[key]) form.append(key, fields[key]);
    }
    // The panel's "Write tags and descriptions" tick (helper spec §5.3): the server's default is on.
    if (fields?.describe === false) form.append('describe', 'false');
    const res = await apiUpload(host, port, `${project(projectId)}/uploads`, form, opts);
    if (res.ok) return res.body;
    const detail = res.body?.detail ?? null;
    const err = new Error(res.status === 0 ? 'The upload was cut off. Check the connection and try again.'
      : noticeFor(res.status, detail, notice));
    err.status = res.status;
    err.code = detail && typeof detail === 'object' ? detail.error : undefined;
    throw err;
  };
  const documents = (id) => `${project(id)}/documents`;
  const document = (id, docId) => `${documents(id)}/${enc(docId)}`;
  return {
    list: () => call('/v1/projects'),
    groups: () => call('/v1/projects/groups'),
    saveGroup: (id, body) => call('/v1/projects/groups' + (id ? '/' + enc(id) : ''), { method: id ? 'PUT' : 'POST', body }),
    deleteGroup: id => call('/v1/projects/groups/' + enc(id), { method: 'DELETE' }),
    moveGroup: (id, direction) => call('/v1/projects/groups/' + enc(id) + '/move/' + direction, { method: 'POST' }),
    fileProject: (id, group, action = 'replace') => call(project(id) + '/group', { method: 'PUT', body: { group_id: group || null, action } }),
    projectDraft: id => call(project(id) + '/description-draft', { method: 'POST' }),
    groupDraft: id => call('/v1/projects/groups/' + enc(id) + '/description-draft', { method: 'POST' }),
    get: (id) => call(project(id)),
    create: (body) => call('/v1/projects', { method: 'POST', body }),
    update: (id, body) => call(project(id), { method: 'PATCH', body }),
    remove: (id) => call(project(id), { method: 'DELETE' }),
    members: (id) => call(`${project(id)}/members`),
    putMember: (id, userId, role) => call(`${project(id)}/members/${enc(userId)}`, { method: 'PUT', body: { role } }),
    removeMember: (id, userId) => call(`${project(id)}/members/${enc(userId)}`, { method: 'DELETE' }),
    events: (id, before) => call(`${project(id)}/events?limit=50${before ? `&before=${enc(before)}` : ''}`),
    fileDoc: (id, contentId, choice) => fileInto(id, contentId, choice),
    readFile,
    downloadFile: async (id, name) => {
      const link = window.document.createElement('a');
      link.href = URL.createObjectURL(await readFile(id));
      link.download = name.split('/').at(-1);
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    },
    findText: (id, query) => call(`${documents(id)}/find-text`, { method: 'POST', body: { query } }),
    documents: (id, signal) => call(documents(id), { signal }),
    history: (id) => call(history(id)),
    savePolicy: (id, body) => call(`${history(id)}/policy`, { method: 'PUT', body }),
    snapshot: (id, name) => call(`${history(id)}/snapshots`, { method: 'POST', body: { name } }),
    manifest: (id, key) => call(`${history(id)}/snapshots/${enc(key)}`),
    restoreSnapshot: (id, key) => call(`${history(id)}/snapshots/${enc(key)}/restore`, { method: 'POST' }),
    deleteSnapshot: (id, key) => call(`${history(id)}/snapshots/${enc(key)}`, { method: 'DELETE' }),
    renameDocument: (id, doc, name, version, previous_name) => call(`${history(id)}/${enc(doc)}/name`, { method: 'PATCH', body: { name, version, previous_name } }),
    compare: (id, doc, before, after) => call(`${history(id)}/${enc(doc)}/compare?before=${enc(before)}&after=${enc(after)}`),
    propose: (id, doc, doc_id, note) => call(`${history(id)}/${enc(doc)}/reviews`, { method: 'POST', body: { doc_id, note } }),
    preview: (id, key) => call(`${history(id)}/reviews/${enc(key)}/changes`),
    decide: (id, key, approve) => call(`${history(id)}/reviews/${enc(key)}`, { method: 'POST', body: { approve } }),
    versions: (id, docId) => call(`${document(id, docId)}/versions`),
    uploadVersion: (id, docId, file, note) => upload(`${document(id, docId)}/versions`, file, note),
    versionFromLibrary: (id, docId, contentId, note) => call(`${document(id, docId)}/versions/from-library`,
      { method: 'POST', body: { doc_id: contentId, note: note || null } }),
    restoreVersion: (id, docId, n) => call(`${document(id, docId)}/versions/${n}/restore`, { method: 'POST' }),
    deleteVersion: (id, docId, n) => call(`${document(id, docId)}/versions/${n}`, { method: 'DELETE' }),
    mergeDocuments: (id, intoId, fromId) => call(`${document(id, intoId)}/merge`, { method: 'POST', body: { from: fromId } }),
    removeDocument: (id, docId) => call(document(id, docId), { method: 'DELETE' }),
    uploadPlan: (id, files) => call(`${project(id)}/uploads/plan`, { method: 'POST', body: { files } }),
    uploadFile,
    myDocs: () => call('/v1/docs'),
    // Tags and descriptions (helper spec §5.8).
    setDescribed: (id, docId, body) => call(document(id, docId), { method: 'PATCH', body }),
    describe: (id, docId) => call(`${document(id, docId)}/describe`, { method: 'POST' }),
    describeMissing: (id) => call(`${documents(id)}/describe-missing`, { method: 'POST' }),
    describeMine: (docId) => call(`/v1/docs/${enc(docId)}/describe`, { method: 'POST' }),
    /** Whether a helper model is set up; any failure reads as off, so nothing is offered that would be refused. */
    helperOn: async () => {
      try {
        const res = await apiFetch(host, port, '/v1/settings/helper');
        return res.ok ? (await res.json()).on === true : false;
      } catch {
        return false;
      }
    },
    reindex: (docId) => call(`/v1/docs/${enc(docId)}/index`, { method: 'POST' }),
    lookup: (q) => call(`/v1/users/lookup?q=${enc(q)}`),
    shares: (docId) => call(`/v1/docs/${enc(docId)}/shares`),
    share: (docId, userId) => call(`/v1/docs/${enc(docId)}/shares/${enc(userId)}`, { method: 'PUT' }),
    unshare: (docId, userId) => call(`/v1/docs/${enc(docId)}/shares/${enc(userId)}`, { method: 'DELETE' }),
    adminProjects: (ownerless) => call(`/v1/admin/projects${ownerless ? '?ownerless=true' : ''}`),
  };
}
