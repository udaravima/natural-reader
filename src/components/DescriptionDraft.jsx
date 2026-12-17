import { Sparkles } from 'lucide-react';
import { useState } from 'react';

export default function DescriptionDraft({ request, onUse, disabled, setBusy }) {
  const [result, setResult] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  async function generate() {
    setLoading(true);
    setBusy(true);
    setError('');
    try { setResult(await request()); }
    catch (e) { setError(e.message); }
    finally { setLoading(false); setBusy(false); }
  }
  return <div className="text-sm">
    <button type="button" disabled={disabled} onClick={generate}
      className="inline-flex min-h-10 items-center gap-2 font-medium underline underline-offset-4 disabled:opacity-60">
      <Sparkles size={16} aria-hidden="true" />{loading ? 'Drafting…' : 'Generate description'}
    </button>
    <p className="text-xs opacity-80">Uses names and saved descriptions with the configured helper model.</p>
    {error && <p role="alert">{error}</p>}
    {result && <div className="my-2 border-s-2 border-blue-500 ps-3">
      <p role="status" className="wrap-anywhere">{result.description}</p>
      {result.sampled && <p className="text-xs">Based on a sample of the available metadata.</p>}
      <button type="button" disabled={disabled} className="min-h-10 underline"
        onClick={() => { onUse(result.description); setResult(null); }}>Use draft</button>
      <button type="button" className="ms-4 min-h-10" onClick={() => setResult(null)}>Discard</button>
    </div>}
  </div>;
}
