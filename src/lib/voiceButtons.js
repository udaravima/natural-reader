import { BANDS } from './voiceSignal';

/**
 * The looks of the floating read-aloud button (Settings → Appearance). Each draws itself on a canvas centred on the
 * pause button, in pixels. `width` × `height`: the pause button. `room`: how far beyond it the drawing may reach, on
 * every side. `stop`: the stop button lies 'in' the same pill, or stands 'out' beside it. `make()` returns
 * draw(c, voice, colours, lively): voice is a createSignal(), lively 0 (still) to 1.6.
 *
 * The first four follow the app's theme (useTheme's `voice`). The last four keep colours of their own.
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

/** Pause while it speaks, play while it is paused, growing into each other. `edge`: an outline, for a sign on nothing. */
function sign(c, voice, colour, x = 0, size = 1, edge = null) {
    c.save(); c.translate(x, 0); c.scale(size, size);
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

function pill(c, { width, height }, colour) {
    c.fillStyle = colour; c.beginPath();
    c.roundRect(-width / 2, -height / 2, width + STOP, height, height / 2); c.fill();
}

/** Bars that stand for the pitches, low to high; with no sound they shrink to dots. */
function bars(c, voice, lively, { x, count, gap, thick, tall, colours }) {
    for (let i = 0; i < count; i++) {
        const h = thick + (tall - thick) * Math.min(1, voice.bands[Math.round(i * (BANDS - 1) / (count - 1))] * lively);
        c.fillStyle = colours[i % colours.length]; c.beginPath();
        c.roundRect(x + i * gap - thick / 2, -h / 2, thick, h, thick / 2); c.fill();
    }
}

const rings = { id: 'rings', name: 'Rings of light', width: 68, height: 68, room: 62, stop: 'out', make() {
    const DOTS = 44, EDGE = 60, sent = [];
    const band = (j, of) => Math.floor(Math.abs(j - of / 2) * (BANDS - 1) / (of / 2));
    return (c, voice, col, lively) => {
        if (voice.beat && lively) {
            sent.push({ r: 31, alpha: voice.beat, shape: Float32Array.from(voice.bands), turn: scatter(voice.t) * TAU });
            if (sent.length > 7) sent.shift();
        }
        for (let i = sent.length - 1; i >= 0; i--) {
            const ring = sent[i];
            ring.r += voice.dt * (30 + 18 * lively) * (.5 + .5 * voice.on);
            ring.alpha -= voice.dt * (voice.on > .5 ? .95 / (.6 + .4 * lively) : 2.4);
            if (ring.alpha <= 0) { sent.splice(i, 1); continue; }
            for (let j = 0; j < DOTS; j++) {
                const b = ring.shape[band(j, DOTS)], a = j / DOTS * TAU + ring.turn, r = ring.r + b * 6 * lively;
                dot(c, Math.cos(a) * r, Math.sin(a) * r, .8 + b * 1.1, ring.alpha * (.35 + .65 * b), col.out);
            }
        }
        dot(c, 0, 0, 28, 1, col.disc);
        for (let j = 0; j < EDGE; j++) {
            const b = voice.bands[band(j, EDGE)] * lively, a = j / EDGE * TAU - Math.PI / 2, r = 30.5 + b * 7;
            dot(c, Math.cos(a) * r, Math.sin(a) * r, 1.05 + b * .8, .6 + .4 * b, col.out);
        }
        sign(c, voice, col.icon, 0, 1 + .1 * voice.level * lively);
    };
} };

const fireflies = { id: 'fireflies', name: 'Fireflies', width: 68, height: 68, room: 72, stop: 'out', make() {
    // Some hold the shape of the sign, the others fly around it. The play sign is 12 columns of 1 to 12: 78 dots.
    const play = Array.from({ length: 12 }, (_, col) => Array.from({ length: col + 1 }, (_, j) => [11 - col * 1.7, (j - col / 2) * 2])).flat();
    const HOLD = play.length, FLY = 54;
    const flies = Array.from({ length: HOLD + FLY }, (_, i) => {
        const side = i % 2 ? 1 : -1, across = Math.floor((i % 6) / 2), row = Math.floor(i / 6);
        return {
            x: 0, y: 0, vx: 0, vy: 0, hold: i < HOLD, far: scatter(i + 200), at: scatter(i) * TAU,
            speed: (.5 + scatter(i + 50)) * (scatter(i + 9) > .5 ? 1 : -1), rim: (i - HOLD) / FLY * TAU,
            pause: [side * (3.6 + across * 2.4), -10 + row * 1.66], play: play[i],
        };
    });
    return (c, voice, col, lively) => {
        const loud = voice.level * lively, speaking = voice.on > .5;
        dot(c, 0, 0, 30 + 1.6 * loud, 1, col.disc);
        for (const p of flies) {
            let x = Math.cos(p.rim) * 26, y = Math.sin(p.rim) * 26;      // paused: the free ones rest on the rim
            if (p.hold) [x, y] = speaking ? p.pause : p.play;
            else if (speaking && lively) {
                const a = p.at + voice.t * p.speed * (.7 + loud);
                const r = 21 + p.far * 10 + loud * (10 + 34 * p.far) + Math.sin(voice.t * 2.1 + p.at * 3) * 3;
                x = Math.cos(a) * r; y = Math.sin(a * 1.13 + p.at) * r;
            }
            if (!lively) { p.x = x; p.y = y; }
            if (voice.beat && speaking) {
                const a = Math.atan2(p.y, p.x) + (p.far - .5) * 1.6;
                const push = voice.beat * lively * (p.hold ? 16 + 34 * p.far : 60 + 170 * p.far);
                p.vx += Math.cos(a) * push; p.vy += Math.sin(a) * push;
            }
            const pull = p.hold ? 150 : 34, calm = Math.exp(-(p.hold ? 13 : 5.5) * voice.dt);
            p.vx = (p.vx + (x - p.x) * pull * voice.dt) * calm; p.vy = (p.vy + (y - p.y) * pull * voice.dt) * calm;
            p.x += p.vx * voice.dt; p.y += p.vy * voice.dt;
            const beyond = Math.hypot(p.x, p.y) > 31;
            const light = p.hold ? .95 : speaking ? .45 + .55 * Math.abs(Math.sin(voice.t * (1 + p.far * 2) + p.at)) : .6;
            dot(c, p.x, p.y, p.hold ? 1.35 : 1 + p.far * .7, light, beyond ? col.out : p.hold ? col.icon : col.dot, !p.hold && speaking);
        }
    };
} };

// Dots only, with nothing behind them: `bare` puts the text under the button out of focus, so the sign stays readable.
const globe = { id: 'globe', name: 'Globe of dots', width: 68, height: 68, room: 30, stop: 'out', bare: true, make() {
    const N = 320;
    const dots = Array.from({ length: N }, (_, i) => {
        const y = 1 - 2 * (i + .5) / N, r = Math.sqrt(1 - y * y), a = i * 2.39996;
        return [Math.cos(a) * r, y, Math.sin(a) * r, Math.min(BANDS - 1, Math.floor(Math.abs(y) * BANDS))];
    });
    const tiltC = Math.cos(.42), tiltS = Math.sin(.42);
    let turn = 0;
    return (c, voice, col, lively) => {
        if (lively) turn += voice.dt * voice.on * (.35 + 1.9 * voice.level * lively);
        const cos = Math.cos(turn), sin = Math.sin(turn);
        for (const [x0, y0, z0, b] of dots) {
            const x = x0 * cos + z0 * sin, z1 = z0 * cos - x0 * sin, y = y0 * tiltC - z1 * tiltS, z = y0 * tiltS + z1 * tiltC;
            const swell = voice.bands[b] * lively, r = 30 + swell * 13, near = (z + 1) / 2, d = Math.hypot(x, y) * r;
            const clear = Math.min(1, Math.max(0, (d - 14) / 5));       // no dots across the sign
            dot(c, x * r, y * r, .7 + near + swell * .5, (.2 + near * .8) * clear, col.out);
        }
        sign(c, voice, col.ink, 0, .95, col.page);
    };
} };

const line = { id: 'line', name: 'Line of speech', width: 178, height: 60, room: STOP, stop: 'in', make() {
    const STEP = 4.2, SECONDS = .055, NOW = 6, sparks = [];
    let run = 0;                    // seconds spoken, so the dots move on instead of flickering in place
    return (c, voice, col, lively) => {
        pill(c, line, col.disc);
        sign(c, voice, col.icon, -60, .95);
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

const pulse = { id: 'pulse', name: 'Blue pulse', width: 110, height: 56, room: STOP, stop: 'in', own: { icon: '#ffffff' }, make: () => (c, voice, _, lively) => {
    pill(c, pulse, '#214edc');
    dot(c, -27, 0, 23, 1, '#ffffff');
    sign(c, voice, '#214edc', -27, .9);
    bars(c, voice, lively, { x: 8, count: 9, gap: 5.2, thick: 3.3, tall: 32, colours: ['#9ad2f9', '#ffffff'] });
} };

const silk = { id: 'silk', name: 'Silk wave', width: 136, height: 56, room: STOP, stop: 'in', own: { icon: '#83fced' }, make() {
    const LINES = [['#8f96d8', 1.5, 2.1, 9], ['#4ba1d7', 1.9, 1.3, 4], ['#83fced', 1.7, 0, 0]];     // colour, waves, start, band
    let drift = 0;
    return (c, voice, _, lively) => {
        if (lively) drift += voice.dt * voice.on * (1.6 + 4 * voice.level * lively);
        pill(c, silk, '#1a2946');
        dot(c, -40, 0, 23, 1, '#28415a');
        sign(c, voice, '#83fced', -40, .9);
        c.lineWidth = 1.8; c.lineCap = 'round';
        for (const [colour, waves, start, b] of LINES) {
            const high = Math.min(17, (voice.level * .5 + voice.bands[b] * .5) * 17 * lively);
            c.strokeStyle = colour; c.beginPath();
            for (let i = 0; i <= 36; i++) {
                const u = i / 36, y = Math.sin(u * waves * TAU + start - drift) * Math.pow(Math.sin(u * Math.PI), 1.6) * high;
                c[i ? 'lineTo' : 'moveTo'](-10 + u * 72, y);
            }
            c.stroke();
        }
    };
} };

const grid = { id: 'grid', name: 'Firefly grid', width: 112, height: 56, room: STOP, stop: 'in', own: { icon: '#ffbf81' }, make: () => (c, voice, _, lively) => {
    pill(c, grid, '#30283a');
    dot(c, -28, 0, 23, 1, '#ffb468');
    sign(c, voice, '#362228', -28, .9);
    for (let i = 0; i < 9; i++) {
        const lit = Math.min(3, voice.bands[Math.round(i * (BANDS - 1) / 8)] * lively * 3.6);
        for (let r = -3; r <= 3; r++) {
            const on = r === 0 ? 1 : Math.min(1, Math.max(0, lit - Math.abs(r) + 1));
            dot(c, 7 + i * 5.7, r * 5.7, 1.75, 1, '#563e45');
            dot(c, 7 + i * 5.7, r * 5.7, 1.75 + on * .2, on, r === 0 ? '#ffc49e' : '#fdaa67');
        }
    }
} };

const echo = { id: 'echo', name: 'Echo rings', width: 98, height: 56, room: STOP, stop: 'in', own: { icon: '#ffffff' }, make() {
    const sent = [];
    return (c, voice, _, lively) => {
        if (voice.beat && lively) { sent.push({ r: 27, alpha: .55 }); if (sent.length > 3) sent.shift(); }
        for (let i = sent.length - 1; i >= 0; i--) {
            const ring = sent[i];
            ring.r += voice.dt * (16 + 12 * lively); ring.alpha -= voice.dt * (voice.on > .5 ? .62 : 1.6);
            if (ring.alpha <= 0) sent.splice(i, 1); else dot(c, -21, 0, ring.r, ring.alpha, '#ff9a7d');
        }
        pill(c, echo, '#423137');
        dot(c, -21, 0, 23, 1, '#f96349');
        sign(c, voice, '#ffffff', -21, .9);
        bars(c, voice, lively, { x: 14, count: 7, gap: 5.2, thick: 3.3, tall: 32, colours: ['#ffffff'] });
    };
} };

export const VOICE_BUTTONS = [rings, fireflies, globe, line, pulse, silk, grid, echo];
export const voiceButton = (id) => VOICE_BUTTONS.find((b) => b.id === id) ?? rings;
