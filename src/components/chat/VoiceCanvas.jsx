import { useEffect, useRef } from 'react';
import { useLatest } from '../../hooks/useLatest';
import { stepTalk, talkColours } from '../../lib/talkStage';
import { createSignal, readClip } from '../../lib/voiceSignal';

const LESS_MOTION = '(prefers-reduced-motion: reduce)';
// Milliseconds between two of Talk's drawings, while it only breathes and while something moves: a conversation can
// last an hour on a phone's battery.
const CALM_MS = 60, LIVELY_MS = 30;
const sharpness = () => Math.min(2, window.devicePixelRatio || 1);

/**
 * One look's drawing (lib/voiceButtons.js), centred on its parent: the read-aloud button, or Talk's stage. It moves to `player`, a ref to the
 * element that plays the reply; without one it moves to a made-up voice, for a preview. `movement`: 0 keeps it still, and so does a
 * device that asks for less motion. Once paused and settled it draws nothing until something changes.
 * `talk`: { phase, muted, ear, player } in Talk (useSpeechWindow): refs to the microphone's readings and to the element
 * that plays the reply.
 * `alone`: no stop button follows it, in the Reader's bar. A narration can last as long as a conversation, so it is
 * drawn as seldom. `loose`: the voice only, large, behind a text. `hidden`: nobody sees it now, so it stops drawing.
 */
export default function VoiceCanvas({ design, colours, movement = 1, paused = false, player = null, scale = 1, talk = null,
    alone = false, loose = false, hidden = false }) {
    const canvas = useRef(null);
    const latest = useLatest({ colours, movement, paused, player, talk, hidden });
    const wake = useRef(null);

    useEffect(() => {
        const c = canvas.current.getContext('2d');
        if (!c) return undefined;
        const sharp = (loose ? 1 : sharpness()) * scale;
        const voice = Object.assign(createSignal(), { alone, loose }), draw = design.make(), less = window.matchMedia?.(LESS_MOTION);
        let frame = 0, last = 0, rest = 0, clip = { url: null, readings: null };

        // The clip on the player, read the first time it is seen. Unreadable: the made-up voice stands in for it.
        const readings = (url) => {
            if (url !== clip.url) {
                const mine = clip = { url, readings: null, failed: false };
                readClip(url).then((found) => { mine.readings = found; }, () => { mine.failed = true; });
            }
            return clip.readings;
        };
        // What the player is saying. Between two clips: nothing.
        const reply = (audio) => {
            if (!audio) return { now: voice.t };
            if (audio.src && !audio.paused && !audio.ended) {
                const found = readings(audio.src);
                if (found) return { readings: found, now: audio.currentTime };
                if (clip.failed) return { now: voice.t };
            } else if (window.speechSynthesis?.speaking) return { now: voice.t };
            return { now: null };
        };
        const tick = (ms) => {
            const now = latest.current, turn = now.talk, still = !now.movement || Boolean(less?.matches);
            const speaking = turn ? turn.phase === 'speaking' : !now.paused;
            if ((turn || alone) && last && ms - last < (turn?.phase === 'listening' && voice.level < .04 ? CALM_MS : LIVELY_MS)) {
                frame = requestAnimationFrame(tick);
                return;
            }
            const dt = Math.min(turn || alone ? .1 : .05, (ms - last) / 1000 || .016);
            last = ms;
            if (turn) stepTalk(voice, dt, { ...turn, still, ear: turn.ear.current, reply: speaking ? reply(turn.player.current) : { now: null } });
            else voice.step(dt, { speaking, still, ...reply(now.player?.current) });
            c.setTransform(1, 0, 0, 1, 0, 0);
            c.clearRect(0, 0, c.canvas.width, c.canvas.height);
            c.setTransform(sharp, 0, 0, sharp, c.canvas.width / 2 - (loose ? design.loose.x * sharp : 0), c.canvas.height / 2);
            draw(c, voice, turn ? talkColours(now.colours, voice.you) : now.colours, still ? 0 : now.movement);
            const asleep = now.hidden || (turn ? voice.sign === 'off' : !speaking);       // muted, or paused
            rest = still || asleep ? rest + dt : 0;
            frame = rest < (still ? .1 : 2.5) ? requestAnimationFrame(tick) : 0;
        };
        wake.current = () => { rest = 0; if (!frame) { last = 0; frame = requestAnimationFrame(tick); } };
        wake.current();
        less?.addEventListener?.('change', wake.current);
        return () => { cancelAnimationFrame(frame); less?.removeEventListener?.('change', wake.current); wake.current = null; };
    }, [design, scale, alone, loose, latest]);

    useEffect(() => { wake.current?.(); }, [colours, movement, paused, player, hidden, talk?.phase, talk?.muted]);

    const sharp = (loose ? 1 : sharpness()) * scale;
    const width = design.width + 2 * design.room, height = design.height + 2 * design.room;
    return (
        <canvas ref={canvas} aria-hidden="true" width={Math.round(width * sharp)} height={Math.round(height * sharp)}
            className="pointer-events-none absolute left-1/2 top-1/2 max-w-none -translate-x-1/2 -translate-y-1/2"
            style={{ width: width * scale, height: height * scale, marginLeft: (talk || alone) && !loose ? -(design.end ?? 0) / 2 * scale : undefined }} />
    );
}
