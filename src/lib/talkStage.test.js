import { describe, it, expect } from 'vitest';
import { stepTalk, talkColours } from './talkStage';
import { VOICE_BUTTONS } from './voiceButtons';
import { HZ, createEar, createSignal, measure } from './voiceSignal';

const NONE = { now: null };
const voiceFrame = Float32Array.from({ length: 512 }, (_, i) => .3 * Math.sin(i / 8));
const talking = () => { const ear = createEar(); for (let i = 0; i < 10; i++) ear.hear(voiceFrame); return ear; };
/** `seconds` of one phase, at 30 drawings a second. */
const stay = (voice, seconds, turn) => {
    for (let i = 0; i < seconds * 30; i++) stepTalk(voice, 1 / 30, { reply: NONE, ear: null, ...turn });
    return voice;
};

describe('stepTalk: whose turn it is', () => {
    it('brings the person\'s voice in, in their colour', () => {
        const voice = stay(createSignal(), 1, { phase: 'hearing', ear: talking() });
        expect(voice).toMatchObject({ sign: 'mic', inward: true });
        expect(voice.you).toBeGreaterThan(.99);
        expect(voice.level).toBeGreaterThan(.9);
    });

    it('while listening shows a little of the microphone, so a person sees it works, and breathes', () => {
        const ear = talking();
        const voice = stay(createSignal(), 1, { phase: 'listening', ear });
        expect(voice.level).toBeGreaterThan(.2);
        expect(voice.level).toBeLessThan(.5);
        expect(stay(voice, 1.3, { phase: 'listening', ear }).breath).toBeGreaterThan(.5);
    });

    it('sends the reply\'s voice out, and ignores the microphone meanwhile', () => {
        const readings = measure(Float32Array.from({ length: 24000 }, (_, i) => .5 * Math.sin(i / 12)));
        const voice = createSignal();
        for (let i = 0; i < 30; i++) stepTalk(voice, 1 / 30, { phase: 'speaking', ear: talking(), reply: { readings, now: i / 30 } });
        expect(readings.count).toBe(HZ);
        expect(voice).toMatchObject({ sign: 'talk', inward: false });
        expect(voice.you).toBeLessThan(.01);
        expect(voice.level).toBeGreaterThan(.8);
        expect(stay(voice, 1, { phase: 'speaking', ear: talking() }).level).toBeLessThan(.01);     // between two sentences
    });

    it('never pretends to a voice while it works something out, whatever the microphone hears', () => {
        for (const phase of ['starting', 'checking', 'thinking']) {
            const voice = stay(createSignal(), 1, { phase, ear: talking() });
            expect(voice).toMatchObject({ sign: 'wait', level: 0, beat: 0 });
            expect(voice.wait).toBeGreaterThan(.99);
        }
    });

    it('drops a cut-off reply at once', () => {
        const voice = createSignal();
        for (let i = 0; i < 30; i++) stepTalk(voice, 1 / 30, { phase: 'speaking', ear: null, reply: { now: i / 30 } });
        stay(voice, .4, { phase: 'hearing', ear: createEar() });
        expect(voice.level).toBeLessThan(.02);
        expect(voice.you).toBeGreaterThan(.9);
    });

    it('muted, shows a crossed-out microphone and no sound, but a reply goes on', () => {
        const voice = stay(createSignal(), 1, { phase: 'listening', muted: true, ear: talking() });
        expect(voice).toMatchObject({ sign: 'off', level: 0, breath: 0 });
        expect(stay(voice, .1, { phase: 'speaking', muted: true }).sign).toBe('talk');
    });

    it('for a device that asks for less motion changes sign and colour at once and nothing else moves', () => {
        const voice = createSignal();
        stepTalk(voice, 1 / 30, { phase: 'hearing', still: true, ear: talking(), reply: NONE });
        expect(voice).toMatchObject({ sign: 'mic', you: 1, level: 0, beat: 0, breath: 0 });
    });
});

it('talkColours goes from the theme\'s colours to the person\'s, and leaves out what has no second one', () => {
    const colours = { out: '#000000', ink: '#123456', you: { out: '#ffffff' } };
    expect(talkColours(colours, 0)).toEqual({ out: '#000000', ink: '#123456' });
    expect(talkColours(colours, .5)).toEqual({ out: '#808080', ink: '#123456' });
    expect(talkColours(colours, 1)).toEqual({ out: '#ffffff', ink: '#123456' });
});

it('every look draws every moment of Talk without an error', () => {
    const calls = [];
    const c = new Proxy({}, { get: (_, name) => (...args) => { calls.push(name); return args; }, set: () => true });
    const colours = { disc: '#111111', dot: '#222222', icon: '#333333', out: '#444444', ink: '#555555', page: '#666666', you: { out: '#777777' } };
    for (const design of VOICE_BUTTONS) {
        const draw = design.make(), voice = createSignal();
        for (const phase of ['starting', 'listening', 'hearing', 'checking', 'thinking', 'speaking']) {
            for (const muted of [false, true]) {
                for (let i = 0; i < 4; i++) {
                    stepTalk(voice, 1 / 30, { phase, muted, ear: talking(), reply: { now: i / 30 } });
                    draw(c, voice, talkColours(colours, voice.you), i % 2);
                }
            }
        }
    }
    expect(calls.length).toBeGreaterThan(1000);
});
