import { useRef } from 'react';
import { Moon, SlidersHorizontal, X } from 'lucide-react';

export default function ReadingControls({ theme, reflow, style, setStyle, speed, onSpeed, sleepTimer, scale, setScale }) {
    const dialog = useRef(null);
    const endTime = sleepTimer?.endsAt && new Date(sleepTimer.endsAt).toLocaleTimeString([], {
        hour: 'numeric', minute: '2-digit',
    });
    const update = patch => setStyle({ ...style, ...patch });
    const field = `p-2 rounded-lg border ${theme.border} ${theme.bgTertiary}`;
    return (
        <>
            <button type="button" title="Reading preferences" aria-haspopup="dialog"
                aria-label={endTime ? `Reading preferences, sleep timer ends at ${endTime}` : 'Reading preferences'}
                className={`flex gap-2 items-center justify-center p-2 rounded-lg ${theme.hover}`}
                onClick={() => dialog.current.showModal()}>
                {endTime ? <Moon size={17} aria-hidden="true" /> : <SlidersHorizontal size={17} aria-hidden="true" />}
                <span className="hidden lg:inline text-sm">Reading</span>
            </button>
            <dialog ref={dialog} aria-label="Reading preferences" data-own-keys
                className={`reader-preferences m-auto w-96 max-w-[94vw] max-h-[90dvh] p-5 rounded-2xl shadow-xl backdrop:bg-black/45 ${theme.bgSecondary} ${theme.text}`}>
                <div className="flex justify-between items-center mb-4">
                    <h2 className="text-lg font-semibold">Reading preferences</h2>
                    <button type="button" aria-label="Close preferences" onClick={() => dialog.current.close()}
                        className={`grid place-items-center p-2 rounded-full ${theme.hover}`}><X size={18} /></button>
                </div>
                <div className="grid gap-5 text-sm">
                    <label className="grid gap-2">
                        <span>Playback speed · {speed}×</span>
                        <input type="range" aria-label="Playback speed" aria-valuetext={`${speed} times`}
                            min="0.5" max="2" step="0.05" value={speed} onChange={e => onSpeed(Number(e.target.value))} />
                    </label>
                    {sleepTimer && <div className="grid gap-1">
                        <label className="flex items-center justify-between gap-2">
                            Sleep timer
                            <select className={field} value={sleepTimer.minutes || 0}
                                onChange={e => sleepTimer.setMinutes(Number(e.target.value))}>
                                <option value={0}>Off</option>
                                {[15, 30, 45, 60].map(m => <option key={m} value={m}>{m} minutes</option>)}
                            </select>
                        </label>
                        <p role="status" className="text-xs">
                            {endTime ? `Narration will pause at ${endTime}.` : 'Pause narration after a set time.'}
                        </p>
                    </div>}
                    <label className="grid gap-2">
                        <span>{reflow ? 'Text size' : 'Page zoom'} · {Math.round(scale * 100)}%</span>
                        <input type="range" aria-label={reflow ? 'Text size' : 'Page zoom'} aria-valuetext={`${Math.round(scale * 100)} percent`}
                            min="0.5" max="3" step="0.1" value={scale} onChange={e => setScale(Number(e.target.value))} />
                    </label>
                    {reflow && <>
                        <label className="flex justify-between items-center">Typeface
                            <select className={field} value={style.face} onChange={e => update({ face: e.target.value })}>
                                <option value="book">Serif</option><option value="system">Sans serif</option>
                            </select>
                        </label>
                        <label className="flex justify-between items-center">Line spacing
                            <select className={field} value={style.spacing} onChange={e => update({ spacing: e.target.value })}>
                                <option value="1.5">Compact</option><option value="1.75">Regular</option><option value="2">Relaxed</option>
                            </select>
                        </label>
                        <label className="flex justify-between items-center">Column width
                            <select className={field} value={style.width} onChange={e => update({ width: e.target.value })}>
                                <option value="48">Narrow</option><option value="66">Standard</option><option value="80">Wide</option>
                            </select>
                        </label>
                        <label className="flex items-center gap-3 min-h-11">
                            <input type="checkbox" className="size-5" checked={style.follow}
                                onChange={e => update({ follow: e.target.checked })} />
                            Follow narration as it plays
                        </label>
                    </>}
                </div>
            </dialog>
        </>
    );
}
