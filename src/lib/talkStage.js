import { BANDS } from './voiceSignal';
import { mix } from './voiceButtons';

/**
 * Whose turn it is in Talk, as the stage draws it. The person's voice comes in, in their colour. The assistant's goes
 * out, in the theme's. Between them nothing pretends to be a voice: a light goes round while something is worked out.
 */
const MOMENTS = {
    starting: { sign: 'wait', wait: 1 },
    // Its turn to be quiet: the microphone shows a little, so a person sees they are heard before a turn has begun.
    listening: { sign: 'mic', you: 1, gain: .45, breathes: true },
    hearing: { sign: 'mic', you: 1, gain: 1 },
    checking: { sign: 'wait', you: 1, wait: 1 },
    thinking: { sign: 'wait', wait: 1 },
    speaking: { sign: 'talk' },
};
const BREATH_S = 4.6;
const QUIET = { count: 0, level: 0, beat: 0, bands: new Float32Array(BANDS), ahead: () => 0 };

/**
 * Moves `voice` (createSignal) one frame on. `ear`: the microphone (createEar). `reply`: { readings, now }, the
 * assistant's clip and its clock, `now` null between two sentences. `muted`: the microphone is closed.
 */
export function stepTalk(voice, dt, { phase, muted = false, still = false, ear, reply }) {
    const moment = MOMENTS[phase] ?? MOMENTS.starting, mine = Boolean(moment.you);
    const ease = (from, to, speed) => (still ? to : from + (to - from) * (1 - Math.exp(-speed * dt)));
    voice.sign = muted && moment.sign !== 'wait' && mine ? 'off' : moment.sign;
    voice.inward = mine;
    voice.you = ease(voice.you, Number(mine), 9);
    voice.wait = ease(voice.wait, moment.wait ?? 0, 8);
    const breath = moment.breathes && !muted && !still ? .5 - .5 * Math.cos(voice.t / BREATH_S * Math.PI * 2) : 0;
    voice.breath = ease(voice.breath, breath, 6);
    if (moment.gain && !muted) voice.step(dt, { speaking: true, still, ear, gain: moment.gain });
    else if (phase === 'speaking' && reply.now !== null) voice.step(dt, { speaking: true, still, ...reply });
    else voice.step(dt, { speaking: true, still, ear: QUIET });
}

/** The theme's colours for the drawing, part of the way to the person's. */
export const talkColours = ({ you, ...colours }, share) => (share <= 0 ? colours
    : Object.fromEntries(Object.entries(colours).map(([name, value]) => [name, mix(value, you?.[name], share)])));

const WORDS = {
    starting: 'Starting', listening: 'Listening', hearing: 'Hearing you', checking: 'Checking', thinking: 'Preparing reply',
    speaking: 'Speaking',
};
const CUT_IN = 'Speak or tap to interrupt.';
const HINTS = {
    starting: 'Allow the microphone if your browser asks.', listening: 'Talk whenever you like.',
    hearing: 'Pause, or tap to send now.', checking: 'Speak to add more.', thinking: CUT_IN, speaking: CUT_IN,
};
const MUTED_HINT = "It can't hear you until you unmute.";

/** What Talk says it is doing, and what a tap on the drawing does now: 'Interrupt', 'Send now' or null. */
export function talkWords({ phase, muted }) {
    const replying = phase === 'speaking' || phase === 'thinking';
    const action = replying ? 'Interrupt' : phase === 'hearing' && !muted ? 'Send now' : null;
    if (!muted) return { status: WORDS[phase], hint: HINTS[phase], action };
    return replying ? { status: `${WORDS[phase]} · Muted`, hint: `Tap to interrupt. ${MUTED_HINT}`, action }
        : { status: 'Muted', hint: MUTED_HINT, action };
}
