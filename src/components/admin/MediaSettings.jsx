import { useEffect, useState } from 'react';
import { apiFetch } from '../../utils/apiFetch';

const path = '/v1/admin/media';
const kinds = ['image', 'audio', 'video'];

export default function MediaSettings({ theme, apiHost, apiPort, showToast }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await apiFetch(apiHost, apiPort, path);
        const body = res.ok && await res.json();
        if (live && body?.settings && Array.isArray(body.providers)) {
          setData(body);
          setForm(body.settings);
        }
      } catch { /* Older servers do not have the media endpoint. */ }
    })();
    return () => { live = false; };
  }, [apiHost, apiPort]);
  if (!data || !form) return null;
  const set = (key, value) => setForm((old) => ({ ...old, [key]: value }));
  const field = `block w-full min-h-11 md:min-h-0 mt-1 p-2 border rounded-md ${theme.bg} ${theme.border} ${theme.text}`;
  const save = async () => {
    setSaving(true);
    try {
      const res = await apiFetch(apiHost, apiPort, path, { method: 'PUT',
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form) });
      if (!res.ok) throw new Error();
      const settings = await res.json();
      setData({ ...data, settings });
      setForm(settings);
      showToast?.('Media settings saved.', 3000);
    } catch {
      showToast?.('Could not save media settings. Check the providers and limits.', 5000);
    } finally { setSaving(false); }
  };
  const invalid = !Number.isInteger(form.daily) || form.daily < 1 || form.daily > 1000 ||
    !Number.isInteger(form.parallel) || form.parallel < 1 || form.parallel > 4;
  return (
    <fieldset disabled={saving} className={`mt-3 space-y-3 border-t pt-3 text-xs ${theme.border} ${theme.textSecondary}`}>
      <legend className={`pr-2 font-bold ${theme.text}`}>Media generation</legend>
      <p>People review each prompt before generation. Jobs continue after the chat closes. External providers may charge per request.</p>
      <label className="flex items-center gap-2 min-h-11 md:min-h-0">
        <input type="checkbox" checked={!!form.figures} onChange={(e) => set('figures', e.target.checked)} />
        Show pictures saved during document conversion
      </label>
      <label className="flex items-center gap-2 min-h-11 md:min-h-0">
        <input type="checkbox" checked={!!form.search} onChange={(e) => set('search', e.target.checked)} />
        Search for media with SearXNG when web search is set to search without asking
      </label>
      <div className="grid gap-2 md:grid-cols-3">
        {kinds.map((kind) => (
          <label key={kind} className="min-w-0">
            {kind[0].toUpperCase() + kind.slice(1)} provider
            <select className={field} value={form[kind]} onChange={(e) => set(kind, e.target.value)}>
              <option value="">Off</option>
              {data.providers.filter((p) => p.kind === kind).map((p) => (
                <option key={p.name} value={p.name}>{p.name} · {p.model || 'Loaded model'} · {p.local ? 'Local' : 'External'}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p>Add provider connections with <code>CHAT_MEDIA_PROVIDERS</code> on the server. For Unsloth Studio, load the image model before generating.</p>
      <div className="grid grid-cols-2 items-end gap-3">
        <label>Requests per person per day
          <input className={field} type="number" min="1" max="1000" value={form.daily} onChange={(e) => set('daily', Number(e.target.value))} />
        </label>
        <label>Simultaneous jobs (1–4)
          <input className={field} type="number" min="1" max="4" value={form.parallel} onChange={(e) => set('parallel', Number(e.target.value))} />
        </label>
      </div>
      <label className="flex items-center gap-2 min-h-11 md:min-h-0">
        <input type="checkbox" checked={form.profiles === null}
          onChange={(e) => set('profiles', e.target.checked ? null : [])} />
        Allow all profiles, including new ones
      </label>
      {form.profiles !== null && <div className="grid gap-1 sm:grid-cols-2">
        {data.profiles.map(({ id, name }) => (
          <label key={id} className="flex items-center gap-2 min-h-11 md:min-h-0">
            <input type="checkbox" checked={form.profiles.includes(id)}
              onChange={(e) => set('profiles', e.target.checked ? [...form.profiles, id] : form.profiles.filter((v) => v !== id))} />
            {name}
          </label>
        ))}
      </div>}
      <button type="button" onClick={save} disabled={invalid || JSON.stringify(form) === JSON.stringify(data.settings)}
        className="min-h-11 md:min-h-0 rounded-md bg-blue-600 px-3 py-2 text-white font-semibold disabled:opacity-50">
        {saving ? 'Saving…' : 'Save media settings'}
      </button>
    </fieldset>
  );
}
