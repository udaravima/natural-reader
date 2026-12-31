import { describe, it, expect } from 'vitest';
import { BANDS, HZ, createEar, createSignal, measure } from './voiceSignal';

const RATE = 24000;
/** Seconds of a tone; `from`..`to` is where it sounds, the rest is silence. */
const tone = (hz, seconds, from = 0, to = seconds, loud = .5) => Float32Array.from({ length: seconds * RATE },
    (_, i) => (i / RATE >= from && i / RATE < to ? loud * Math.sin(2 * Math.PI * hz * i / RATE) : 0));
const strongest = (m, f) => m.bands.reduce((best, band, b) => (band[f] > m.bands[best][f] ? b : best), 0);

describe('measure: what a clip sounds like, moment by moment', () => {
    it('is loud where the voice is, silent elsewhere, and marks the start once', () => {
        const m = measure(tone(300, 1, .4, .8));
        expect(m.count).toBe(HZ);
        expect(m.level[5]).toBe(0);
        expect(m.level[30]).toBeGreaterThan(.9);
        expect(m.level[48]).toBe(0);
        const starts = [...m.beat.keys()].filter((f) => m.beat[f] > 0);
        expect(starts).toHaveLength(1);
        expect(Math.abs(starts[0] / HZ - .4)).toBeLessThan(.05);
    });

    it('puts a low voice in a low band and a hiss in a high one', () => {
        const low = strongest(measure(tone(150, .5)), 10), high = strongest(measure(tone(5000, .5)), 10);
        expect(low).toBeLessThan(3);
        expect(high).toBeGreaterThan(BANDS - 3);
    });

    it('moves as much for a quiet voice as for a loud one, and not at all for silence', () => {
        const quiet = measure(tone(300, 1, .4, .8, .02)), loud = measure(tone(300, 1, .4, .8, .9));
        expect(quiet.level[30]).toBeCloseTo(loud.level[30], 2);
        expect(Math.max(...measure(new Float32Array(RATE)).level)).toBe(0);
    });
});

describe('createSignal: what the button draws from', () => {
    const readings = measure(tone(300, 1, .4, .8));
    const run = (signal, frames, input) => { for (let i = 0; i < frames; i++) signal.step(1 / 60, input(i / 60)); };

    it('follows the clip by the player\'s clock and passes each syllable on once', () => {
        const signal = createSignal(), beats = [];
        run(signal, 36, (t) => { if (signal.beat) beats.push(t); return { speaking: true, readings, now: t }; });
        expect(signal.level).toBeGreaterThan(.8);
        expect(beats).toHaveLength(1);
        expect(signal.ahead(0)).toBeGreaterThan(.9);
        expect(signal.ahead(.35)).toBe(0);              // the silence still to come
    });

    it('settles to nothing when paused, but keeps its place', () => {
        const signal = createSignal();
        run(signal, 36, (t) => ({ speaking: true, readings, now: t }));
        run(signal, 90, () => ({ speaking: false, readings, now: null }));
        expect(signal.level).toBeLessThan(.01);
        expect(signal.on).toBeLessThan(.01);
        expect(signal.ahead(0)).toBeGreaterThan(.9);
    });

    it('is quiet between two clips, moves to a made-up voice when there is nothing to read, and can keep still', () => {
        const quiet = createSignal(), madeUp = createSignal(), still = createSignal();
        run(quiet, 60, () => ({ speaking: true, now: null }));
        expect(quiet.level).toBe(0);
        let most = 0;
        run(madeUp, 240, (t) => { most = Math.max(most, madeUp.level); return { speaking: true, now: t }; });
        expect(most).toBeGreaterThan(.5);
        run(still, 60, (t) => ({ speaking: true, still: true, readings, now: t }));
        expect([still.level, still.beat, still.on]).toEqual([0, 0, 1]);
    });
});

describe('createEar: the microphone while a person speaks', () => {
    /** One of the microphone's frames: 512 samples at 16 kHz of a tone, `loud` at its peak. */
    const frame = (loud, hz = 300) => Float32Array.from({ length: 512 }, (_, i) => loud * Math.sin(2 * Math.PI * hz * i / 16000));
    const hear = (ear, count, loud, hz) => { for (let i = 0; i < count; i++) ear.hear(frame(loud, hz)); };

    it('is still in a quiet room and lively for a voice near the microphone', () => {
        const ear = createEar();
        hear(ear, 5, .002);                              // about -57 dBFS
        expect(ear.level).toBe(0);
        hear(ear, 5, .3);
        expect(ear.level).toBeGreaterThan(.9);
        expect(ear.bands.indexOf(Math.max(...ear.bands))).toBeLessThan(5);
    });

    it('gets used to a soft voice, so it moves the drawing too', () => {
        const soft = createEar(), loud = createEar();
        hear(soft, 30, .03);
        hear(loud, 30, .3); hear(loud, 1, .03);
        expect(soft.level).toBeGreaterThan(loud.level * 1.5);
    });

    it('marks the start of a syllable once and remembers the last moments, never the future', () => {
        const ear = createEar(), beats = [];
        for (let i = 0; i < 20; i++) { ear.hear(frame(i < 10 ? 0 : .3)); if (ear.beat) beats.push(i); }
        expect(beats).toEqual([10]);
        expect(ear.ahead(-.1)).toBeGreaterThan(.9);
        expect(ear.ahead(-.5)).toBe(0);
        expect(ear.ahead(.1)).toBe(0);
    });
});
