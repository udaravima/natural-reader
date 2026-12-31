import { BANDS } from './voiceSignal';

/**
 * The looks of the floating read-aloud button and of Talk's stage (Settings → Appearance). Each draws itself on a canvas centred on the
 * pause button, in pixels. `width` × `height`: the pause button. `room`: how far beyond it the drawing may reach, on
 * every side. `stop`: the stop button lies 'in' the same pill, or stands 'out' beside it. `make()` returns
 * draw(c, voice, colours, lively): voice is a createSignal(), lively 0 (still) to 1.6. `end`: how much longer than
 * `width` the pill is in Talk, where no stop button follows it.
 *
 * The first four follow the app's theme (useTheme's `voice`). The last four keep colours of their own.
 *
 * In Talk the voice also says whose turn it is (createSignal): the person's voice comes in, in the second colour, the
 * assistant's goes out. `sign`: the picture in the middle, in place of pause and play.
 *
 * Two more flags on the voice: `alone`, no stop button follows the pill, so it ends at `end`; and `loose`, the voice
 * by itself behind a text (TalkPhone), with no sign, disc or pill, all of it in the theme's `out`. `loose` on a design
 * says where that is: `x`, the middle of its moving part, and `scale`, the size that fills a phone.
 */
const TAU = Math.PI * 2;
export const STOP = 44;       // the stop button's place at the end of a pill

const scatter = (i) => { const v = Math.sin(i * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); };

function dot(c, x, y, r, alpha, colour, glow = false) {
    if (alpha <= .01) return;
    c.fillStyle = colour;
    if (glow) { c.globalAlpha = alpha * .16; c.beginPath(); c.arc(x, y, r * 3.4, 0, TAU); c.fill(); }
    c.globalAlpha = Math.min(1, alpha);
    c.beginPath(); c.arc(x, y, r, 0, TAU); c.fill();
    c.globalAlpha = 1;
}

const channels = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** `k` of the way from one #rrggbb colour to another. */
export function mix(from, to, k) {
    if (k <= 0 || !to) return from;
    if (k >= 1) return to;
    const b = channels(to);
    return '#' + channels(from).map((v, i) => Math.round(v + (b[i] - v) * k).toString(16).padStart(2, '0')).join('');
}

/** A light that runs around while something is worked out: 0..1 for the place `at` (0..1) of a ring or a row. */
const passing = (voice, at) => { const v = at - voice.t * .55; return Math.pow(v - Math.floor(v), 2.5); };

/** Talk's signs. The microphone while it listens, sound waves while the assistant speaks, three dots while it works. */
const SIGNS = {
    mic(c) {
        c.roundRect(-3.6, -10.5, 7.2, 13, 3.6);
        c.moveTo(-7, -.5); c.arc(0, -.5, 7, Math.PI, 0, true); c.moveTo(0, 6.5); c.lineTo(0, 10.5);
    },
    off(c) { SIGNS.mic(c); c.moveTo(-9, -10); c.lineTo(9, 10); },
    talk(c, voice) {
        for (let i = -2; i <= 2; i++) {
            const h = [9, 6, 3.5][Math.abs(i)] * (.75 + .35 * voice.level);
            c.moveTo(i * 4.4, -h); c.lineTo(i * 4.4, h);
        }
    },
};

function talkSign(c, voice, colour, edge) {
    if (voice.sign === 'wait') {
        for (let i = -1; i <= 1; i++) {
            const lit = .45 + .55 * Math.pow(Math.max(0, Math.sin(voice.t * 3.6 - i * .9)), 2);
            if (edge) dot(c, i * 7.5, 0, 4.2, 1, edge);
            dot(c, i * 7.5, 0, 2.4, lit, colour);
        }
        return;
    }
    c.lineCap = 'round'; c.lineJoin = 'round';
    for (const [style, wide] of [[edge, 6], [colour, 2.1]]) {
        if (!style) continue;
        c.strokeStyle = style; c.lineWidth = wide; c.beginPath(); SIGNS[voice.sign](c, voice); c.stroke();
    }
}

/** Pause while it speaks, play while it is paused, growing into each other. `edge`: an outline, for a sign on nothing. */
function sign(c, voice, colour, x = 0, size = 1, edge = null) {
    if (voice.loose) return;
    c.save(); c.translate(x, 0); c.scale(size, size);
    if (voice.sign) { talkSign(c, voice, colour, edge); c.restore(); return; }
    c.fillStyle = colour; c.beginPath();
    if (voice.on > .5) {
        const h = 18 * (.6 + .4 * voice.on);
        c.roundRect(-8, -h / 2, 5, h, 1.5); c.roundRect(3, -h / 2, 5, h, 1.5);
    } else {
        const g = 1 - voice.on;
        c.moveTo(-6 * g, -10 * g); c.lineTo(-6 * g, 10 * g); c.lineTo(11 * g, 0); c.closePath();
    }
    if (edge) { c.strokeStyle = edge; c.lineWidth = 4; c.lineJoin = 'round'; c.stroke(); }
    c.fill(); c.restore();
}

/** The pill has room for the stop button at its end. Where none follows, `end` rounds it off. */
function pill(c, voice, { width, height, end = 0 }, colour) {
    if (voice.loose) return;
    c.fillStyle = colour; c.beginPath();
    c.roundRect(-width / 2, -height / 2, width + (voice.sign || voice.alone ? end : STOP), height, height / 2); c.fill();
}

/**
 * Column `i` of `count`, 0..1. For a read-aloud each column is a pitch, low to high. In Talk the last half second runs
 * through them: away from the sign when the assistant speaks, towards it when the person does.
 */
function column(voice, i, count) {
    const pitch = voice.bands[Math.round(i * (BANDS - 1) / (count - 1))];
    if (!voice.sign) return pitch;
    const ago = (voice.inward ? count - 1 - i : i) * .055;
    return Math.max(voice.ahead(-ago) * (.7 + .3 * pitch), .13 * voice.breath, .34 * voice.wait * passing(voice, i / count));
}

/** Bars, one a column; with no sound they shrink to dots. */
function bars(c, voice, lively, { x, count, gap, thick, tall, colours }) {
    for (let i = 0; i < count; i++) {
        const h = thick + (tall - thick) * Math.min(1, column(voice, i, count) * lively);
        c.fillStyle = colours[i % colours.length]; c.beginPath();
        c.roundRect(x + i * gap - thick / 2, -h / 2, thick, h, thick / 2); c.fill();
    }
}

const rings = { id: 'rings', name: 'Rings of light', width: 68, height: 68, room: 62, stop: 'out', loose: { x: 0, scale: 2.4 }, make() {
    const DOTS = 44, EDGE = 60, REACH = 44, sent = [];
    const band = (j, of) => Math.floor(Math.abs(j - of / 2) * (BANDS - 1) / (of / 2));
    return (c, voice, col, lively) => {
        if (voice.beat && lively) {
            const { inward } = voice;
            sent.push({ r: inward ? 31 + REACH : 31, inward, alpha: voice.beat, shape: Float32Array.from(voice.bands), turn: scatter(voice.t) * TAU });
            if (sent.length > 7) sent.shift();
        }
        for (let i = sent.length - 1; i >= 0; i--) {
            const ring = sent[i], over = ring.inward !== voice.inward || voice.wait > .5;     // the other one's turn
            if (ring.inward) ring.r -= voice.dt * (64 + 18 * lively);
            else ring.r += voice.dt * (30 + 18 * lively) * (.5 + .5 * voice.on);
            ring.alpha -= voice.dt * (over ? 5 : ring.inward ? .5 : voice.on > .5 ? .95 / (.6 + .4 * lively) : 2.4);
            if (ring.alpha <= 0 || ring.inward && ring.r < 32) { sent.splice(i, 1); continue; }
            for (let j = 0; j < DOTS; j++) {
                const b = ring.shape[band(j, DOTS)], a = j / DOTS * TAU + ring.turn, r = ring.r + b * 6 * lively;
                dot(c, Math.cos(a) * r, Math.sin(a) * r, .8 + b * 1.1, ring.alpha * (.35 + .65 * b), col.out);
            }
        }
        const calm = 1.6 * voice.breath - 1.2 * voice.wait;       // breathing while it listens, gathered while it works
        if (!voice.loose) dot(c, 0, 0, 28 + calm, 1, col.disc);
        for (let j = 0; j < EDGE; j++) {
            const b = voice.bands[band(j, EDGE)] * lively, a = j / EDGE * TAU - Math.PI / 2, r = 30.5 + b * 7 + calm * 1.4;
            const lit = voice.wait * passing(voice, j / EDGE);
            dot(c, Math.cos(a) * r, Math.sin(a) * r, 1.05 + b * .8 + lit * .9, (.6 - .35 * voice.wait) + .4 * b + .75 * lit, col.out);
        }
        sign(c, voice, col.icon, 0, 1 + .1 * voice.level * lively);
    };
} };

/** Where firefly `i` of `n` stands in each of Talk's signs. */
function inSigns(i, n) {
    const u = (i + .5) / n, along = (list, v) => list[Math.min(list.length - 1, Math.floor(v * list.length))];
    const mic = (v) => {
        if (v < .52) { const k = Math.floor(v / .52 * 40), row = Math.floor(k / 4); return [(k % 4 - 1.5) * 2.1 * (row % 9 ? 1 : .6), -11 + row * 1.5]; }
        if (v < .86) { const a = Math.PI * (1 - (v - .52) / .34); return [Math.cos(a) * 8, Math.sin(a) * 8]; }
        return [0, 8 + (v - .86) / .14 * 4];
    };
    const slash = (v) => [-10 + v * 20, -11 + v * 22];
    const waves = [-2, -1, 0, 1, 2].flatMap((b) => { const h = [10, 7, 4][Math.abs(b)]; return Array.from({ length: h * 2 }, (_, k) => [b * 4.6, -h + k + .5]); });
    const three = [-1, 0, 1].flatMap((b) => Array.from({ length: 12 }, (_, k) => { const a = k * 2.4, r = Math.sqrt(k) * .8; return [b * 8 + Math.cos(a) * r, Math.sin(a) * r]; }));
    return { mic: mic(u), off: u < .7 ? mic(u / .7) : slash((u - .7) / .3), talk: along(waves, u), wait: along(three, u) };
}

// Dots only, with nothing behind them: `bare` puts the text under the button out of focus, so the sign stays readable.
const fireflies = { id: 'fireflies', name: 'Fireflies', width: 68, height: 68, room: 72, stop: 'out', bare: true, loose: { x: 0, scale: 2.5 }, make() {
    // Some hold the shape of the sign, the others fly around it. The play sign is 12 columns of 1 to 12: 78 dots.
    const play = Array.from({ length: 12 }, (_, col) => Array.from({ length: col + 1 }, (_, j) => [11 - col * 1.7, (j - col / 2) * 2])).flat();
    const HOLD = play.length, FLY = 54;
    const flies = Array.from({ length: HOLD + FLY }, (_, i) => {
        const side = i % 2 ? 1 : -1, across = Math.floor((i % 6) / 2), row = Math.floor(i / 6);
        return {
            x: 0, y: 0, vx: 0, vy: 0, hold: i < HOLD, far: scatter(i + 200), at: (i + scatter(i)) / FLY * TAU,
            speed: (.5 + scatter(i + 50)) * (scatter(i + 9) > .5 ? 1 : -1), rim: (i - HOLD) / FLY * TAU,
            pause: [side * (3.6 + across * 2.4), -10 + row * 1.66], play: play[i], ...(i < HOLD && inSigns(i, HOLD)),
        };
    });
    return (c, voice, col, lively) => {
        const loud = voice.level * lively, speaking = voice.on > .5, way = voice.inward ? -1 : 1;
        const flying = voice.loose ? flies.slice(HOLD) : flies;
        for (const p of flying) if (p.hold) dot(c, p.x, p.y, 3.2, 1, col.page);      // the sign's edge, under all of it
        for (const p of flying) {
            let x = Math.cos(p.rim) * 26, y = Math.sin(p.rim) * 26;      // paused: the free ones rest on the rim
            if (p.hold) [x, y] = voice.sign ? p[voice.sign] : speaking ? p.pause : p.play;
            else if (voice.wait > .5 && lively) {                        // working: one ring, all turning the same way
                const a = p.rim + voice.t * .9;
                x = Math.cos(a) * 25; y = Math.sin(a) * 25;
            } else if (speaking && lively) {
                const a = p.at + voice.t * p.speed * (.7 + loud);
                // Out from the middle for the assistant. For the person: out there already, and drawn in by the voice.
                const r = (voice.inward ? 33 + p.far * 26 - loud * 30 * p.far : 23 + p.far * 12 + loud * (8 + 34 * p.far))
                    + Math.sin(voice.t * 2.1 + p.at * 3) * 4 + 3 * voice.breath;
                x = Math.cos(a) * r; y = Math.sin(a) * r;
            }
            if (!lively) { p.x = x; p.y = y; }
            if (voice.beat && speaking) {
                const a = Math.atan2(p.y, p.x) + (p.far - .5) * 1.6;
                const push = voice.beat * lively * (p.hold ? (16 + 34 * p.far) * (voice.sign ? .35 : 1) : (60 + 170 * p.far) * way);
                p.vx += Math.cos(a) * push; p.vy += Math.sin(a) * push;
            }
            const pull = p.hold ? 150 : 34, calm = Math.exp(-(p.hold ? 13 : 5.5) * voice.dt);
            p.vx = (p.vx + (x - p.x) * pull * voice.dt) * calm; p.vy = (p.vy + (y - p.y) * pull * voice.dt) * calm;
            p.x += p.vx * voice.dt; p.y += p.vy * voice.dt;
            const light = p.hold ? .95 : speaking ? .45 + .55 * Math.abs(Math.sin(voice.t * (1 + p.far * 2) + p.at)) : .6;
            dot(c, p.x, p.y, p.hold ? 1.35 : 1 + p.far * .7, light, p.hold ? col.ink : col.out, !p.hold && speaking);
        }
    };
} };

const globe = { id: 'globe', name: 'Globe of dots', width: 68, height: 68, room: 30, stop: 'out', bare: true, loose: { x: 0, scale: 3 }, make() {
    const N = 320;
    const dots = Array.from({ length: N }, (_, i) => {
        const y = 1 - 2 * (i + .5) / N, r = Math.sqrt(1 - y * y), a = i * 2.39996;
        return [Math.cos(a) * r, y, Math.sin(a) * r, Math.min(BANDS - 1, Math.floor(Math.abs(y) * BANDS))];
    });
    const tiltC = Math.cos(.42), tiltS = Math.sin(.42);
    let turn = 0, wide = 0;       // wide: the dots stand further out, for a voice that draws them in
    return (c, voice, col, lively) => {
        if (lively) turn += voice.dt * voice.on * (.35 + .8 * voice.wait + 1.9 * voice.level * lively) * (voice.inward ? -1 : 1);
        wide += (Number(voice.inward) - wide) * Math.min(1, voice.dt * 7);
        const rest = 30 + 10 * wide + 1.6 * voice.breath - 2.5 * voice.wait;
        const cos = Math.cos(turn), sin = Math.sin(turn);
        for (const [x0, y0, z0, b] of dots) {
            const x = x0 * cos + z0 * sin, z1 = z0 * cos - x0 * sin, y = y0 * tiltC - z1 * tiltS, z = y0 * tiltS + z1 * tiltC;
            const swell = voice.bands[b] * lively, r = rest + swell * (13 - 25 * wide), near = (z + 1) / 2, d = Math.hypot(x, y) * r;
            const clear = Math.min(1, Math.max(0, (d - 14) / 5));       // no dots across the sign
            dot(c, x * r, y * r, .7 + near + swell * .5, (.2 + near * .8) * clear, col.out);
        }
        sign(c, voice, col.ink, 0, .95, col.page);
    };
} };

const line = { id: 'line', name: 'Line of speech', width: 178, height: 60, room: STOP, stop: 'in', loose: { x: 22, scale: 2.5 }, make() {
    const STEP = 4.2, SECONDS = .055, NOW = 6, sparks = [];
    let run = 0;                    // seconds spoken, so the dots move on instead of flickering in place
    return (c, voice, col, lively) => {
        pill(c, voice, line, col.disc);
        sign(c, voice, col.icon, -60, .95);
        if (voice.sign) {              // Talk: the voice runs out from the sign, or in towards it
            if (lively) run += voice.dt;
            const shift = run % SECONDS / SECONDS;
            for (let i = 0; i <= 31; i++) {
                const away = i + (voice.inward ? -shift : shift), x = -40 + away * STEP;
                if (x < -40 || x > 84) continue;
                const ago = (voice.inward ? 30 - i + shift : i + shift) * SECONDS, edge = Math.min(1, (x + 42) / 10, (86 - x) / 12);
                const tall = Math.max(voice.ahead(-ago), voice.ahead(-ago - .025)) * 4.4 * Math.min(1.2, lively ? .55 + .45 * lively : 1);
                const rows = Math.round(tall), lit = voice.wait * passing(voice, i / 31);
                for (let r = -rows; r <= rows; r++) {
                    dot(c, x, r * 4.1, 1.25 + .7 * lit + .3 * voice.breath, (rows ? .85 : .4 + .25 * voice.breath + .6 * lit) * edge, voice.loose ? col.out : col.dot);
                }
            }
            return;
        }
        run += voice.on > .5 && lively ? voice.dt : 0;
        const shift = run % SECONDS;
        for (let i = -11; i <= 20; i++) {
            const s = i * SECONDS - shift, x = NOW + s / SECONDS * STEP;
            if (x < -40 || x > 86) continue;
            const here = Math.max(0, 1 - Math.abs(x - NOW) / 9) * voice.on, edge = Math.min(1, (x + 40) / 12, (86 - x) / 14);
            const rows = Math.round(Math.max(voice.ahead(s), voice.ahead(s + .02)) * 4.4 * Math.min(1.2, lively ? .55 + .45 * lively : 1));
            for (let r = -rows; r <= rows; r++) {
                dot(c, x, r * 4.1, 1.25 + here * .7, ((x < NOW ? .4 : .7) * (1 - here) + here) * edge, here > .3 ? col.icon : col.dot);
            }
        }
        if (voice.beat && lively) for (let i = 0; i < 5; i++) {
            sparks.push({ x: NOW, y: (scatter(voice.t + i) - .5) * 22, vx: -10 - scatter(voice.t * 3 + i) * 26, vy: (scatter(voice.t * 7 + i) - .5) * 60 * lively, alpha: 1 });
        }
        for (let i = sparks.length - 1; i >= 0; i--) {
            const p = sparks[i];
            p.x += p.vx * voice.dt; p.y += p.vy * voice.dt; p.alpha -= voice.dt * 1.9;
            if (p.alpha <= 0 || Math.abs(p.y) > 26) sparks.splice(i, 1);
            else dot(c, p.x, p.y, 1.1, p.alpha, col.dot);
        }
    };
} };

const pulse = { id: 'pulse', name: 'Blue pulse', width: 110, height: 56, room: STOP, end: 12, stop: 'in', own: { icon: '#ffffff' }, loose: { x: 29, scale: 3 }, make: () => (c, voice, col, lively) => {
    pill(c, voice, pulse, '#214edc');
    if (!voice.loose) dot(c, -27, 0, 23, 1, '#ffffff');
    sign(c, voice, '#214edc', -27, .9);
    bars(c, voice, lively, { x: 8, count: 9, gap: 5.2, thick: 3.3, tall: 32, colours: voice.loose ? [col.out] : [mix('#9ad2f9', '#ffd27a', voice.you), '#ffffff'] });
} };

const silk = { id: 'silk', name: 'Silk wave', width: 136, height: 56, room: STOP, end: 10, stop: 'in', own: { icon: '#83fced' }, loose: { x: 26, scale: 3.4 }, make() {
    const LINES = [['#8f96d8', 1.5, 2.1, 9, '#c98bb0'], ['#4ba1d7', 1.9, 1.3, 4, '#e08a4f'], ['#83fced', 1.7, 0, 0, '#ffd38a']];     // colour, waves, start, band, the person's colour
    let drift = 0;
    return (c, voice, col, lively) => {
        if (lively) drift += voice.dt * voice.on * (1.6 + 4 * voice.level * lively) * (voice.inward ? -1 : 1);
        pill(c, voice, silk, '#1a2946');
        if (!voice.loose) dot(c, -40, 0, 23, 1, '#28415a');
        sign(c, voice, mix('#83fced', '#ffd38a', voice.you), -40, .9);
        c.lineWidth = 1.8; c.lineCap = 'round';
        for (const [colour, waves, start, b, yours] of LINES) {
            const high = Math.min(17, Math.max((voice.level * .5 + voice.bands[b] * .5) * 17 * lively, 2.4 * voice.breath, 3.2 * voice.wait));
            c.strokeStyle = voice.loose ? col.out : mix(colour, yours, voice.you); c.beginPath();
            for (let i = 0; i <= 36; i++) {
                const u = i / 36, y = Math.sin(u * waves * TAU + start - drift) * Math.pow(Math.sin(u * Math.PI), 1.6) * high;
                c[i ? 'lineTo' : 'moveTo'](-10 + u * 72, y);
            }
            c.stroke();
        }
    };
} };

const grid = { id: 'grid', name: 'Firefly grid', width: 112, height: 56, room: STOP, end: 16, stop: 'in', own: { icon: '#ffbf81' }, loose: { x: 30, scale: 3.4 }, make: () => (c, voice, col, lively) => {
    pill(c, voice, grid, '#30283a');
    if (!voice.loose) dot(c, -28, 0, 23, 1, mix('#ffb468', '#8fc4ff', voice.you));
    sign(c, voice, '#362228', -28, .9);
    for (let i = 0; i < 9; i++) {
        const lit = Math.min(3, column(voice, i, 9) * lively * 3.6);
        for (let r = -3; r <= 3; r++) {
            const on = r === 0 ? 1 : Math.min(1, Math.max(0, lit - Math.abs(r) + 1));
            if (!voice.loose) dot(c, 7 + i * 5.7, r * 5.7, 1.75, 1, '#563e45');
            dot(c, 7 + i * 5.7, r * 5.7, 1.75 + on * .2, on, voice.loose ? col.out : r === 0 ? mix('#ffc49e', '#c3defc', voice.you) : mix('#fdaa67', '#74b4fb', voice.you));
        }
    }
} };

const echo = { id: 'echo', name: 'Echo rings', width: 98, height: 56, room: STOP, end: 12, stop: 'in', own: { icon: '#ffffff' }, loose: { x: -21, scale: 3 }, make() {
    const sent = [];
    return (c, voice, col, lively) => {
        const { inward, loose } = voice, red = loose ? col.out : mix('#ff9a7d', '#7dbcff', voice.you);
        if (voice.beat && lively) { sent.push({ r: inward ? 50 : 27, inward, alpha: .55 }); if (sent.length > 3) sent.shift(); }
        for (let i = sent.length - 1; i >= 0; i--) {
            const ring = sent[i], over = ring.inward !== inward || voice.wait > .5;
            ring.r += voice.dt * (ring.inward ? -(26 + 14 * lively) : 16 + 12 * lively);
            ring.alpha -= voice.dt * (over ? 4 : ring.inward ? .3 : voice.on > .5 ? .62 : 1.6);
            if (ring.alpha <= 0 || ring.r < 24) sent.splice(i, 1); else dot(c, -21, 0, ring.r, ring.alpha, red);
        }
        pill(c, voice, echo, '#423137');
        if (!loose) dot(c, -21, 0, 23 + voice.breath - voice.wait, 1, mix('#f96349', '#2f7de0', voice.you));
        sign(c, voice, '#ffffff', -21, .9);
        bars(c, voice, lively, { x: loose ? -36.6 : 14, count: 7, gap: 5.2, thick: 3.3, tall: 32, colours: [loose ? col.out : '#ffffff'] });
    };
} };

export const VOICE_BUTTONS = [rings, fireflies, globe, line, pulse, silk, grid, echo];
export const voiceButton = (id) => VOICE_BUTTONS.find((b) => b.id === id) ?? rings;
