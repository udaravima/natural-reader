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

const re = new Float32Array(SIZE), im = new Float32Array(SIZE);

/** One moment of sound, SIZE samples from `start`: its loudness, and each pitch band's strength through `put(b, v)`. */
function reading(samples, start, rate, put) {
    const edge = (b) => Math.floor(120 * Math.pow(58, b / BANDS) / rate * SIZE);
    let power = 0;
    for (let i = 0; i < SIZE; i++) {
        const v = samples[start + i] || 0;
        power += v * v;
        re[i] = v * (.5 - .5 * Math.cos(TAU * i / SIZE)); im[i] = 0;
    }
    fft(re, im);
    for (let b = 0; b < BANDS; b++) {
        const from = edge(b), to = Math.max(from + 1, edge(b + 1));
        let sum = 0;
        for (let k = from; k < to; k++) sum += re[k] * re[k] + im[k] * im[k];
        put(b, Math.sqrt(sum / (to - from)));
    }
    return Math.sqrt(power / SIZE);
}

/** { count, level, beat, bands } for mono samples at RATE; `beat` is above 0 only on the reading where a syllable starts. */
export function measure(samples) {
    const hop = RATE / HZ, count = Math.ceil(samples.length / hop);
    const level = new Float32Array(count), beat = new Float32Array(count);
    const bands = Array.from({ length: BANDS }, () => new Float32Array(count));
    for (let f = 0; f < count; f++) level[f] = reading(samples, f * hop, RATE, (b, v) => { bands[b][f] = v; });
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

const EAR_RATE = 16000, EAR_HZ = EAR_RATE / SIZE, EAR_KEEPS = 64;     // frames: the last 2 s of loudness
const QUIET_DB = -50, LOUD_DB = -12;                                 // a quiet room is about -57 dBFS

/**
 * The person's voice while they speak, from the frames the microphone hands over (512 samples at 16 kHz, 31 a second).
 * Unlike a clip it has no future, and how loud this person gets is learned as they go. It keeps readings, not sound.
 */
export function createEar() {
    const past = new Float32Array(EAR_KEEPS), tops = new Float32Array(BANDS).fill(.02);
    let loudest = .4, lastBeat = -EAR_HZ;
    const ear = {
        count: 0, level: 0, beat: 0, bands: new Float32Array(BANDS),
        hear(frame) {
            const raw = new Float32Array(BANDS);
            const loud = 20 * Math.log10(reading(frame, 0, EAR_RATE, (b, v) => { raw[b] = v; }) || 1e-6);
            const heard = Math.min(1, Math.max(0, (loud - QUIET_DB) / (LOUD_DB - QUIET_DB)));
            loudest = Math.max(.4, heard, loudest * .998);
            ear.level = Math.pow(heard / loudest, 2.2);
            for (let b = 0; b < BANDS; b++) {
                tops[b] = Math.max(.02, raw[b], tops[b] * .995);
                ear.bands[b] = Math.pow(raw[b] / tops[b], .7) * Math.min(1, ear.level * 2);
            }
            const rise = ear.level - ear.ahead(-1 / EAR_HZ);
            ear.beat = rise > .22 && ear.count - lastBeat > 5 ? Math.min(1, .45 + rise) : 0;
            if (ear.beat) lastBeat = ear.count;
            past[ear.count % EAR_KEEPS] = ear.level;
            ear.count += 1;
        },
        /** The loudness `s` seconds from now: only the past is known. */
        ahead(s) {
            const back = Math.round(-s * EAR_HZ);
            return back < 0 || back >= Math.min(EAR_KEEPS, ear.count) ? 0 : past[(ear.count - 1 - back) % EAR_KEEPS];
        },
    };
    return ear;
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
 *
 * Talk adds whose turn it is (lib/talkStage.js), and a read-aloud leaves these alone: `sign`, what the middle shows;
 * `inward`, the voice comes in, not out; `you`, 0..1 towards the person's colour; `wait`, 0..1 while nobody speaks and
 * something is being worked out; `breath`, 0..1 slowly in and out while it listens.
 */
export function createSignal() {
    let clip = null, position = 0, seen = 0, made = null, live = null, heard = 0;
    const signal = {
        t: 0, dt: 0, on: 1, level: 0, beat: 0, bands: new Float32Array(BANDS),
        sign: null, inward: false, you: 0, wait: 0, breath: 0,
        ahead: (s) => {
            if (live) return live.ahead(s) * live.gain;
            return made !== null ? madeUp.level(Math.max(0, made + s)) : clip?.level[Math.round((position + s) * HZ)] ?? 0;
        },
        /**
         * `now`: seconds into `readings`, or with no readings the made-up voice's clock; null while there is no sound.
         * `ear`: the microphone (createEar) in place of both, and `gain`, how much of it to show.
         */
        step(dt, { speaking, readings = null, now = null, still = false, ear = null, gain = 1 }) {
            const ease = (from, to, up, down) => from + (to - from) * (1 - Math.exp(-(to > from ? up : down) * dt));
            live = ear && { ahead: ear.ahead, gain };
            if (ear) {
                signal.dt = dt; signal.t += dt; signal.on = 1;
                signal.level = ease(signal.level, still ? 0 : ear.level * gain, 38, 11);
                for (let b = 0; b < BANDS; b++) signal.bands[b] = ease(signal.bands[b], still ? 0 : ear.bands[b] * gain, 34, 10);
                signal.beat = !still && ear.count !== heard ? ear.beat * gain : 0;
                heard = ear.count;
                return;
            }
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
