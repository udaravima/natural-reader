import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, Film, Image as Picture, Music, Loader2 } from 'lucide-react';
import { apiFetch } from '../../utils/apiFetch';
import { buildApiUrl } from '../../utils/url';

function previewType(url, picture) {
  if (url.protocol !== 'https:' || url.username || url.password || url.origin === location.origin
    || !/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(url.hostname) || /(^localhost$|\.local$|\.localhost$|^\d+\.|:)/i.test(url.hostname)) return null;
  if (/\.(mp4|webm|ogv)$/i.test(url.pathname)) return 'video';
  if (/\.(mp3|wav|ogg|flac|m4a|opus)$/i.test(url.pathname)) return 'audio';
  if (picture || /\.(png|jpe?g|webp|gif|avif)$/i.test(url.pathname)) return 'image';
  return null;
}

// Only our markup enters the empty sandbox. Never embed a remote document,
// allow scripts, send a referrer, or start a network request on render.
function frame(url, type) {
  const src = url.href.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
  const tag = type === 'image' ? 'img' : type;
  return `<!doctype html><meta name="referrer" content="no-referrer">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${url.origin}; media-src ${url.origin}; style-src 'unsafe-inline'">
    <style>body{margin:0;display:grid;place-items:center;height:100vh;background:#0f172a}img,video,audio{width:100%;height:100vh;object-fit:contain}</style>
    <${tag} controls playsinline preload="metadata" src="${src}" alt="Linked image"></${tag}>`;
}

export function UserText({ text }) {
  return text.split(/(https:\/\/[^\s<>"]+)/gi).map((part, index) => {
    if (index % 2 === 0) return part;
    try {
      const url = new URL(part);
      if (previewType(url, false)) return <MediaLink key={index} href={part} own>{part}</MediaLink>;
    } catch { /* Incomplete addresses stay as text. */ }
    return part;
  });
}

// Room for a video id or a short search; a sentence or a row of figures is longer.
const carriesText = (url) => url.search.length + url.hash.length > 20 || (url.host + url.pathname).length > 120;

// The model chooses a link's words, and a file or web page it read can talk it into choosing the address too, with
// other text packed inside. So a link names its site, and one with room for such text asks before it is followed.
// `own`: the person typed the address themselves.
export function MediaLink({ href, picture = false, own = false, children }) {
  const [loaded, setLoaded] = useState(null);
  let url;
  try { url = new URL(href); } catch { /* A relative link is just a link. */ }
  const type = url && previewType(url, picture);
  const outside = url && /^https?:$/.test(url.protocol) && url.origin !== location.origin;
  const allowed = () => own || !outside || !carriesText(url) || window.confirm(
    `Open this link to ${url.host}?\n\n${url.href}\n\nThe address carries text to that site. Check that nothing in it is private.`);
  const ask = (e) => { if (!allowed()) e.preventDefault(); };
  const link = <a href={href} target="_blank" rel="noopener noreferrer" className="text-blue-500 underline break-all"
    onClick={ask} onAuxClick={(e) => { if (e.button === 1) ask(e); }}>{children}</a>;
  if (!type) return outside && children !== href ? <>{link} <span className="text-xs opacity-75 break-all">({url.host})</span></> : link;
  const open = loaded === url.href;
  return (
    <span className="inline-block w-full my-1.5 rounded-lg border border-slate-400/35 px-3 py-1 align-middle text-xs">
      <span className="flex items-center justify-between gap-2 flex-wrap">
        <span className="min-w-0 flex-1">{link}<span className="block opacity-75 break-all">{url.host}</span></span>
        <button type="button" className="min-h-11 font-semibold hover:underline" onClick={() => { if (open) setLoaded(null); else if (allowed()) setLoaded(url.href); }}>
          {open ? 'Close preview' : `Load ${type}`}
        </button>
      </span>
      {open ? <iframe title={`Linked ${type} from ${url.host}`} sandbox="" referrerPolicy="no-referrer"
        allow="fullscreen" className={`my-2 rounded w-full border-0 ${type === 'audio' ? 'h-16' : 'aspect-video'}`}
        srcDoc={frame(url, type)} /> :
        <span className="block pb-1 opacity-75">Loading contacts this site and shares your IP address.</span>}
    </span>
  );
}

const icons = { image: Picture, audio: Music, video: Film };
const button = 'inline-flex min-h-11 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold hover:underline';

export function ReplyMedia({ item, apiHost, apiPort }) {
  if (item.id && /^[a-f0-9-]{36}$/.test(item.id)) return <MediaJob id={item.id} apiHost={apiHost} apiPort={apiPort} />;
  if (/^[0-9a-f]{64}$/.test(item.doc) && Number.isSafeInteger(item.number) && item.number > 0) {
    const src = buildApiUrl(apiHost, apiPort, `/v1/docs/${item.doc}/figures/${item.number}.png`);
    return <a href={src} target="_blank" rel="noreferrer">
      <img className="my-2 max-h-[60vh] w-full object-contain" loading="lazy" src={src} alt={`Document picture ${item.number}`} />
    </a>;
  }
  if (Array.isArray(item.links)) return item.links.slice(0, 3).map((link, i) =>
    typeof link?.url === 'string' && link.url.startsWith('https://') && typeof link.title === 'string'
      ? <MediaLink key={i} href={link.url}>{link.title}</MediaLink> : null);
  return null;
}

export function MediaJob({ id, apiHost, apiPort }) {
  const path = `/v1/chat/media/${id}`;
  const [job, setJob] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const refresh = useCallback(async () => {
    const current = ++sequence.current;
    try {
      const res = await apiFetch(apiHost, apiPort, path);
      if (!res.ok) throw new Error();
      const data = await res.json();
      if (sequence.current === current) {
        setJob({ ...data, checkedAt: Date.now() });
        setError('');
      }
    } catch {
      if (sequence.current === current) setError('Could not check this media request.');
    }
  }, [apiHost, apiPort, path]);
  const waiting = ['queued', 'running'].includes(job?.state);
  const poll = !job || waiting;
  useEffect(() => {
    let stopped = false;
    let timer;
    const tick = async () => {
      await refresh();
      if (!stopped && poll) timer = setTimeout(tick, 5000);
    };
    if (poll) tick();
    return () => { stopped = true; clearTimeout(timer); };
  }, [refresh, poll]);

  const act = async (action) => {
    setBusy(true);
    sequence.current++;
    try {
      const res = await apiFetch(apiHost, apiPort, `${path}/${action}`, { method: 'POST' });
      if (!res.ok) {
        const body = await res.json();
        setError(typeof body.detail === 'string' ? body.detail : 'Could not update the request.');
      } else await refresh();
    } catch {
      setError('Connection lost. Check the request before trying again.');
    } finally { setBusy(false); }
  };
  const Icon = icons[job?.kind] || Picture;
  const src = buildApiUrl(apiHost, apiPort, path + '/file');
  const ready = job?.state === 'ready';
  const elapsed = job?.started_at ? Math.max(0, Math.floor((job.checkedAt - Date.parse(job.started_at)) / 60000)) : 0;
  return (
    <section className="my-3 w-full overflow-hidden rounded-xl border border-slate-400/35 text-sm" aria-label="Chat media">
      <div className="flex items-center gap-2 bg-slate-400/10 px-3 py-2 text-xs">
        <Icon size={16} aria-hidden="true" />
        <strong className="capitalize">{job?.kind || 'Media'}</strong>
        <span className="truncate opacity-75">{job?.provider}</span>
        {waiting && <span role="status" className="ml-auto inline-flex items-center gap-1.5">
          <Loader2 className="animate-spin motion-reduce:animate-none" size={13} />
          {job.state === 'queued' ? 'Queued' : `Generating${elapsed ? ' · ' + elapsed + ' min' : '…'}`}
        </span>}
        {job?.state === "cancelled" && <span role="status" className="ml-auto">Cancelled</span>}
        {ready && <a href={src + '?download=true'} className={button + ' ml-auto'}><Download size={14} />Download</a>}
      </div>
      {ready && job.kind === 'image' && <a href={src} target="_blank" rel="noreferrer">
        <img className="w-full max-h-[70vh] object-contain" loading="lazy" alt={job.prompt} src={src} /></a>}
      {ready && job.kind === 'video' && <video className="w-full max-h-[70vh]" src={src} controls playsInline preload="metadata" />}
      {ready && job.kind === 'audio' && <audio className="w-full" src={src} controls preload="metadata" />}
      <div className="p-3 space-y-2">
        {job && <div className="whitespace-pre-wrap break-words max-h-48 overflow-auto">{job.prompt}</div>}
        {waiting && job.progress != null && <progress className="w-full" max="100" value={job.progress} aria-label="Generation progress" />}
        {error && <div role="alert">{error} <button className={button} onClick={refresh}>Refresh</button></div>}
        {job?.error && <div role="alert">{job.error}</div>}
        {job && !ready && <div className="flex flex-wrap gap-2 justify-between items-center">
          <span className="text-xs opacity-75 flex-1 min-w-32">{waiting ? 'You can leave this chat. Cancelling here may not stop provider work.' :
            `Send this prompt to ${job.provider}. This uses one media request and may incur charges.`}</span>
          <button type="button" disabled={busy} onClick={() => act(waiting ? 'cancel' : 'start')}
            className={button + (waiting ? ' border border-slate-400/40' : ' bg-blue-600 text-white')}>
            {waiting ? 'Cancel' : job.state === 'offered' ? `Generate ${job.kind}` : 'Try again'}
          </button>
        </div>}
      </div>
    </section>
  );
}
