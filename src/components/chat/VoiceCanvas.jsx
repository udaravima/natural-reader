import { useEffect, useRef } from 'react';
import { useLatest } from '../../hooks/useLatest';
import { createSignal, readClip } from '../../lib/voiceSignal';

const LESS_MOTION = '(prefers-reduced-motion: reduce)';
const sharpness = () => Math.min(2, window.devicePixelRatio || 1);

/**
 * One read-aloud button's drawing (lib/voiceButtons.js), centred on its parent. It moves to `player`, a ref to the
 * element that plays the reply; without one it moves to a made-up voice, for a preview. `movement`: 0 keeps it still, and so does a
 * device that asks for less motion. Once paused and settled it draws nothing until something changes.
 */
export default function VoiceCanvas({ design, colours, movement = 1, paused = false, player = null, scale = 1 }) {
    const canvas = useRef(null);
    const latest = useLatest({ colours, movement, paused, player });
    const wake = useRef(null);

    useEffect(() => {
        const c = canvas.current.getContext('2d');
        if (!c) return undefined;
        const sharp = sharpness() * scale;
        const voice = createSignal(), draw = design.make(), less = window.matchMedia?.(LESS_MOTION);
        let frame = 0, last = 0, rest = 0, clip = { url: null, readings: null };

        // The clip on the player, read the first time it is seen. Unreadable: the made-up voice stands in for it.
        const readings = (url) => {
            if (url !== clip.url) {
                const mine = clip = { url, readings: null, failed: false };
                readClip(url).then((found) => { mine.readings = found; }, () => { mine.failed = true; });
            }
            return clip.readings;
        };
        const tick = (ms) => {
            const now = latest.current, audio = now.player?.current, still = !now.movement || Boolean(less?.matches);
            const dt = Math.min(.05, (ms - last) / 1000 || .016), speaking = !now.paused;
            last = ms;
            let sound = { now: null };                     // between two clips: quiet
            if (!audio) sound = { now: voice.t };
            else if (audio.src && !audio.paused && !audio.ended) {
                const found = readings(audio.src);
                if (found) sound = { readings: found, now: audio.currentTime };
                else if (clip.failed) sound = { now: voice.t };
            } else if (window.speechSynthesis?.speaking) sound = { now: voice.t };
            voice.step(dt, { speaking, still, ...sound });
            c.setTransform(1, 0, 0, 1, 0, 0);
            c.clearRect(0, 0, c.canvas.width, c.canvas.height);
            c.setTransform(sharp, 0, 0, sharp, c.canvas.width / 2, c.canvas.height / 2);
            draw(c, voice, now.colours, still ? 0 : now.movement);
            rest = speaking && !still ? 0 : rest + dt;
            frame = rest < (still ? .1 : 2.5) ? requestAnimationFrame(tick) : 0;
        };
        wake.current = () => { rest = 0; if (!frame) { last = 0; frame = requestAnimationFrame(tick); } };
        wake.current();
        less?.addEventListener?.('change', wake.current);
        return () => { cancelAnimationFrame(frame); less?.removeEventListener?.('change', wake.current); wake.current = null; };
    }, [design, scale, latest]);

    useEffect(() => { wake.current?.(); }, [colours, movement, paused, player]);

    const sharp = sharpness() * scale;
    const width = design.width + 2 * design.room, height = design.height + 2 * design.room;
    return (
        <canvas ref={canvas} aria-hidden="true" width={Math.round(width * sharp)} height={Math.round(height * sharp)}
            className="pointer-events-none absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2"
            style={{ width: width * scale, height: height * scale }} />
    );
}
