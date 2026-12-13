/**
 * One function per route of the people's phone API (/v1/phone/*): what a line manager, or the maintainer of a
 * project on a line, does. Each resolves to parsed JSON, or throws an Error whose message is the notice to show, with
 * its HTTP status and `reason` code on it (the same refusal handling as the admin's phoneApi).
 *
 * What each route is for, and who may use it (the server decides; the line JSON's `can` says what this person may):
 *   lines()                  the lines I manage and the lines my projects are on, each with `can`
 *   updateLine(id, body)     a manager's edit: greeting, voice {voice, accent}, maxCallS, maxCalls, enabled
 *   voices(id)               the voices of the line's own engine: { engine, label, voices, accents? }
 *   greeting(id)             the saved welcome as a WAV Blob
 *   attach(id, body)         put a project on a free line, or change the profile or access of the one on it
 *   detach(id)               take the project off the line
 *   calls(id), call(id)      the line's calls; one call with its words where this person may read them
 *   deleteCall(id)           a manager deletes one call
 */
import { apiFetch } from '../utils/apiFetch';
import { lineProfiles, refusal } from './phoneApi';

const BASE = '/v1/phone';
const enc = encodeURIComponent;

export function phoneLinesApi(host, port) {
  const call = async (path, { method = 'GET', body } = {}) => {
    const opts = { method };
    if (body !== undefined) {
      opts.headers = { 'Content-Type': 'application/json' };
      opts.body = JSON.stringify(body);
    }
    const res = await apiFetch(host, port, `${BASE}${path}`, opts);
    if (!res.ok) throw await refusal(res);
    return res.json();
  };
  const line = (id) => `/lines/${enc(id)}`;
  return {
    profiles: () => lineProfiles(host, port),
    lines: () => call('/lines'),
    updateLine: (id, body) => call(line(id), { method: 'PATCH', body }),
    voices: (id) => call(`${line(id)}/voices`),
    /** The saved welcome as a WAV Blob, for "Hear the welcome". */
    greeting: async (id) => {
      const res = await apiFetch(host, port, `${BASE}${line(id)}/clips/greeting`);
      if (!res.ok) throw await refusal(res);
      return res.blob();
    },
    /** `{ projectId, profileId, access }`: access is 'anyone' or 'verified'. */
    assign: (id, projectId, assigned) => call(`${line(id)}/projects/${enc(projectId)}`, { method: assigned ? 'PUT' : 'DELETE' }),
    attach: (id, body) => call(`${line(id)}/attachment`, { method: 'PUT', body }),
    detach: (id) => call(`${line(id)}/attachment`, { method: 'DELETE' }),
    calls: (id) => call(`${line(id)}/calls`),
    call: (id) => call(`/calls/${enc(id)}`),
    deleteCall: (id) => call(`/calls/${enc(id)}`, { method: 'DELETE' }),
  };
}
