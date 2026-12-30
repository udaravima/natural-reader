/**
 * What a voice is doing right now, for the read-aloud button to move to: how loud it is, which pitches it holds and
 * when a syllable starts. It is worked out once from the clip's own sound and then looked up by the player's clock, so
 * the sound itself is never rerouted: a design that fails can't silence the voice.
 */
export const HZ = 50;         // readings a second
export const BANDS = 12;      // pitch bands, 120 Hz to 7 kHz, evenly spaced to the ear
const RATE = 24000, SIZE = 512, TAU = Math.PI * 2;

/** In-place FFT; both arrays are SIZE long, a power of two. */
function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
        let bit = n >> 1;
        for (; j & bit; bit >>= 1) j ^= bit;
        j ^= bit;
        if (i < j) [re[i], re[j]] = [re[j], re[i]];
    }
    for (let len = 2; len <= n; len <<= 1) {
        for (let k = 0; k < len / 2; k++) {
            const cos = Math.cos(-TAU * k / len), sin = Math.sin(-TAU * k / len);
            for (let i = k; i < n; i += len) {
                const q = i + len / 2, r = re[q] * cos - im[q] * sin, m = re[q] * sin + im[q] * cos;
                re[q] = re[i] - r; im[q] = im[i] - m;
                re[i] += r; im[i] += m;
            }
        }
    }
}

/** Scales readings to 0..1 against the clip's own loud parts, so a quiet voice moves the button as much as a loud one. */
function even(values) {
    const top = Float32Array.from(values).sort()[Math.floor(values.length * .96)];
    for (let i = 0; i < values.length; i++) values[i] = top > 1e-4 ? Math.pow(Math.min(1, values[i] / top), .7) : 0;
}

/** { count, level, beat, bands } for mono samples at RATE; `beat` is above 0 only on the reading where a syllable starts. */
export function measure(samples) {
    const hop = RATE / HZ, count = Math.ceil(samples.length / hop);
    const level = new Float32Array(count), beat = new Float32Array(count);
    const bands = Array.from({ length: BANDS }, () => new Float32Array(count));
    const edge = (b) => Math.floor(120 * Math.pow(58, b / BANDS) / RATE * SIZE);
    const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
    for (let f = 0; f < count; f++) {
        let power = 0;
        for (let i = 0; i < SIZE; i++) {
            const v = samples[f * hop + i] || 0;
            power += v * v;
            re[i] = v * (.5 - .5 * Math.cos(TAU * i / SIZE)); im[i] = 0;
        }
        level[f] = Math.sqrt(power / SIZE);
        fft(re, im);
        for (let b = 0; b < BANDS; b++) {
            const from = edge(b), to = Math.max(from + 1, edge(b + 1));
            let sum = 0;
            for (let k = from; k < to; k++) sum += re[k] * re[k] + im[k] * im[k];
            bands[b][f] = Math.sqrt(sum / (to - from));
        }
    }
    even(level);
    bands.forEach(even);
    for (let f = 0, last = -HZ; f < count; f++) {
        const rise = level[f] - (level[f - 3] ?? 0);
        if (rise > .22 && f - last > 7) { beat[f] = Math.min(1, .45 + rise); last = f; }
    }
    return { count, level, beat, bands };
}

/** The readings of the clip at `url` (a blob: URL the player holds). */
export async function readClip(url) {
    const bytes = await (await fetch(url)).arrayBuffer();
    const sound = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
    return measure(sound.getChannelData(0));
}

/** A made-up voice, for a preview and for the browser's own speech, whose sound a page can't read. */
export const madeUp = {
    level: (t) => Math.sin(t * .83) < -.8 ? 0 : Math.pow(Math.max(0, .5 + .5 * Math.sin(t * 15 + 2.6 * Math.sin(t * 1.9))), 1.4),
    band: (b, t) => madeUp.level(t) * (.45 + .55 * Math.sin(t * (2.1 + b * .37) + b * 1.7)),
};

/**
 * What the designs read each frame. `on` goes from 1 (speaking) to 0 (paused). `level` and `bands` are 0..1, smoothed:
 * quick to rise, slower to fall. `beat` is above 0 on the frame a syllable starts. `ahead(s)` is the loudness `s`
 * seconds from now, or before now.
 */
export function createSignal() {
    let clip = null, position = 0, seen = 0, made = null;
    const signal = {
        t: 0, dt: 0, on: 1, level: 0, beat: 0, bands: new Float32Array(BANDS),
        ahead: (s) => (made !== null ? madeUp.level(Math.max(0, made + s)) : clip?.level[Math.round((position + s) * HZ)] ?? 0),
        /** `now`: seconds into `readings`, or with no readings the made-up voice's clock; null while there is no sound. */
        step(dt, { speaking, readings = null, now = null, still = false }) {
            const ease = (from, to, up, down) => from + (to - from) * (1 - Math.exp(-(to > from ? up : down) * dt));
            signal.dt = dt; signal.t += dt;
            signal.on = still ? Number(speaking) : ease(signal.on, Number(speaking), 14, 14);
            if (now !== null) { made = readings ? null : now; clip = readings; position = now; }
            const talking = speaking && now !== null && !still, f = Math.round(position * HZ);
            signal.level = ease(signal.level, talking ? signal.ahead(0) : 0, 38, 11);
            for (let b = 0; b < BANDS; b++) {
                const to = !talking ? 0 : readings ? readings.bands[b][f] ?? 0 : madeUp.band(b, now);
                signal.bands[b] = ease(signal.bands[b], to, 34, 10);
            }
            signal.beat = 0;
            if (talking && readings) {
                for (let i = Math.max(seen + 1, f - 6); i <= f; i++) signal.beat = Math.max(signal.beat, readings.beat[i] || 0);
            } else if (talking && madeUp.level(now) > .5 && madeUp.level(now - dt) <= .5) signal.beat = .8;
            seen = f;
        },
    };
    return signal;
}
