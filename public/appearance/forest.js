/* Black Forest: a forest behind the page, as a laser scanner would record it. Every tree, the ground and the
 * polar bear are clouds of dots, made here from seeds. Plain WebGL, no library, nothing is downloaded.
 * It costs nothing at rest: some seconds after the last touch the wind dies down and nothing is drawn.
 * Made by make-kit.py from the router theme (e1c0dc6). Change it there, not here. */
(function () {
'use strict';
if (window.FOREST) return;                          // loaded twice
/* What the page asks for: data-... on the script tag, or window.FOREST_OPTIONS set before it. See the skill's SKILL.md. */
const asked = { ...(document.currentScript ? document.currentScript.dataset : {}), ...window.FOREST_OPTIONS };
const began = performance.now(), root = document.documentElement, whole = asked.mode !== 'strip';
const cv = document.createElement('canvas'), gl = cv.getContext('webgl', { antialias: false, alpha: false, powerPreference: 'low-power' });
if (!gl) return;
cv.id = 'forest'; cv.setAttribute('aria-hidden', 'true'); document.body.prepend(cv);
const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
root.dataset.forest = whole ? 'full' : 'strip';
const strip = !whole, small = Math.min(innerWidth, innerHeight) < 600;       // behind a page: only a strip at the top

/* ---- settings. The first group is what a person can choose (kept in the browser), the second is ours. */
const mine = { scene: 'clearing', quality: 'auto', light: 'lantern', bear: 'stands', flies: 'on' };
const opt = { ...mine, size: .8, near: 1.5, far: 1.2, mist: 1, branching: .3, leaves: .3, dist: 16.5, yaw: .25, swarm: 60, wave: 1 };
const first = { ...opt };       // the values as delivered, for "Start again"
/* the fine knobs: [smallest, largest, step]. A rebuild is only needed for the ones that change the dots themselves. */
const NUM = { size: [.3, 2, .05], near: [0, 5, .1], far: [.3, 3, .1], branching: [0, 1, .05], leaves: [0, 1, .05], mist: [0, 2.5, .1], dist: [5, 26, .1], yaw: [-3.14, 3.14, .01], swarm: [10, 200, 5], wave: [0, 2, .1] };
const REBUILD = { near: 1, far: 1, branching: 1, leaves: 1 };
const LISTS = { scene: ['clearing', 'tree'], quality: ['auto', 'full', 'medium', 'light', 'picture'], light: ['lantern', 'tree', 'off'], bear: ['stands', 'walks', 'click'], flies: ['on', 'off'] };
const keep = (asked.name || 'forest') + '.';
const store = (box, k, v) => { try { if (v === undefined) return box().getItem(keep + k); if (v === null) box().removeItem(keep + k); else box().setItem(keep + k, v); } catch (e) { /* private window: not kept */ } return null; };
const local = () => localStorage, session = () => sessionStorage;
for (const k of ['size', 'near', 'far', 'mist', 'branching', 'leaves', 'dist', 'yaw', 'swarm', 'wave']) if (asked[k] !== undefined && isFinite(asked[k])) opt[k] = first[k] = +asked[k];      // "Start again" goes back to what the page asked for
for (const k in mine) { if (LISTS[k].includes(asked[k])) opt[k] = asked[k]; const v = store(local, k); if (LISTS[k].includes(v)) opt[k] = v; }
for (const k in NUM) { const v = parseFloat(store(local, k)); if (isFinite(v)) opt[k] = Math.min(NUM[k][1], Math.max(NUM[k][0], v)); }
if (strip) opt.scene = 'clearing';
/* Quality: how many dots, milliseconds between two pictures, sharpness, bigger dots where there are fewer.
 * calm: no wind; a new picture is drawn only when something changes. */
const LEVELS = {
	full: { amount: 1, gap: 40, busy: 30, dpr: 1.75, grow: 1 }, medium: { amount: .45, gap: 50, busy: 33, dpr: 1.25, grow: 1.25 },
	light: { amount: .18, gap: 80, busy: 40, dpr: 1, grow: 1.7 }, picture: { amount: .3, gap: 100, busy: 100, dpr: 1, grow: 1.4, calm: true } };
let level = 'light';
const part = strip ? .35 : 1, bigger = strip ? 1.15 : 1;      // the strip is small: a third of the dots fills it, and a page opens faster
const REST = strip ? 4000 : 20000;                  // ms after the last touch until the wind dies down

/* ---- the workshop: makes all dots. It runs in the background (a web worker gets this function as text),
 * so the page never stands still, and it uses nothing from outside. */
function workshop() {
/* ---- numbers from a seed: the same seed always gives the same tree, whatever the density */
function dice(seed) {
	const next = () => { seed = seed + 0x6D2B79F5 | 0; let v = Math.imul(seed ^ seed >>> 15, 1 | seed); v = v + Math.imul(v ^ v >>> 7, 61 | v) ^ v; return ((v ^ v >>> 14) >>> 0) / 4294967296; };
	const R = (a = 0, b = 1) => a + (b - a) * next();
	return { R, G: () => (next() + next() + next() - 1.5) * .82 };
}
const TREE = 0, GROUND = 1, BEAR = 2, BARK = 3;
const land = (x, z) => .35 * Math.sin(x * .13 + 1.7) * Math.cos(z * .11) + .16 * Math.sin(x * .41 + z * .33) - .1;
/* A growing list of dots: x y z | light sway kind chance [| normal] */
function cloud(width) {
	let d = new Float32Array(width << 16), n = 0;
	return {
		put(x, y, z, light, sway, kind, chance, nx, ny, nz) {
			if (n + width > d.length) { const b = new Float32Array(d.length * 2); b.set(d); d = b; }
			d[n] = x; d[n + 1] = y; d[n + 2] = z; d[n + 3] = light; d[n + 4] = sway; d[n + 5] = kind; d[n + 6] = chance;
			if (width > 7) { d[n + 7] = nx; d[n + 8] = ny; d[n + 9] = nz; }
			n += width;
		},
		get count() { return n / width; },
		mixed() {                                    // in random order, so that drawing only the first part thins it evenly
			const { R } = dice(7);
			for (let i = n / width - 1; i > 0; i--) { const j = Math.floor(R(0, i + 1)) * width, k = i * width; for (let e = 0; e < width; e++) { const v = d[k + e]; d[k + e] = d[j + e]; d[j + e] = v; } }
			return d.slice(0, n);
		}
	};
}
const pick = (sums, v) => { let a = 0, b = sums.length - 1; while (a < b) { const m = a + b >> 1; if (sums[m] < v) a = m + 1; else b = m; } return a; };
const adder = list => { let s = 0; return list.map(w => s += w); };

/* A spruce: whorls of drooping boughs, needles hanging off them, dense outside and hollow inside.
 * Every kind of tree gives dots one by one, at height 0 to 1: [x, y, z, light, sway]. */
function spruce(seed) {
	const { R } = dice(seed), bare = R(.05, .2), droop = R(.25, .5), wide = R(.15, .2), lean = R(-.012, .012), boughs = [];
	for (let h = bare; h < .985; h += R(.012, .026)) {
		const count = Math.round(R(4, 7)), turn = R(0, 6.28), t = (h - bare) / (1 - bare);
		for (let i = 0; i < count; i++) { const a = turn + i / count * 6.28 + R(-.3, .3); boughs.push([h, Math.cos(a), Math.sin(a), wide * Math.pow(1 - t, .82) * R(.62, 1.12) * Math.min(1, .45 + t * 5)]); }
	}
	const sums = adder(boughs.map(b => b[3] + .01)), all = sums[sums.length - 1];
	return { r: .2, dot({ R, G }) {
		if (R() < .065) { const h = Math.pow(R(), 1.3), a = R(0, 6.28), r = .011 * (1 - h); return [Math.cos(a) * r + lean * h, h, Math.sin(a) * r, .32, 0]; }
		const [h, c, s, len] = boughs[pick(sums, R(0, all))], u = Math.pow(R(), .62), side = G() * .034 * (1.15 - u), r = len * u;
		return [c * r - s * side + lean * h, h - droop * r + .16 * r * u - Math.abs(G()) * .02 * (1.2 - u), s * r + c * side, .22 + .78 * u * u * R(.45, 1), h * u];
	} };
}
/* A branching tree: a trunk that forks, limbs that wander towards the light, twigs at the ends. */
function branching(seed, deep) {
	const { R, G } = dice(seed), seg = [], unit = v => { const l = Math.hypot(...v) || 1; return v.map(n => n / l); };
	const off = (d, by) => {                         // a direction, turned away by an angle, to any side
		const a = R(0, 6.283), e = unit(Math.abs(d[1]) < .9 ? [-d[2], 0, d[0]] : [1, 0, 0]), f = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]];
		return unit(d.map((v, i) => v * Math.cos(by) + (e[i] * Math.cos(a) + f[i] * Math.sin(a)) * Math.sin(by)));
	};
	(function grow(at, d, len, rad, depth) {
		const steps = depth ? 6 : 8, bend = depth ? .2 + .03 * depth : .07; let r0 = rad;
		for (let i = 1; i <= steps; i++) {
			d = unit([d[0] + G() * bend, d[1] + G() * bend + (depth ? .055 : .03), d[2] + G() * bend]);
			const to = at.map((v, k) => v + d[k] * len / steps), r1 = rad * (1 - i / steps * (depth ? .5 : .34));
			seg.push([at, to, r0, r1, depth]); at = to; r0 = r1;
			if (depth < deep && i > (depth ? 1 : 4) && i < steps && R() < (depth ? .42 : .5)) grow(at, off(d, R(.6, 1.15)), len * R(.42, .7) * (depth ? 1 : 1.25), r1 * R(.42, .62), depth + 1);
		}
		if (depth < deep) for (let i = 0, n = depth ? 2 : 3; i < n; i++) grow(at, off(d, R(.25, .72)), len * R(.6, .86) * (depth ? 1 : 1.05), r0 * R(.62, .8), depth + 1);
	})([0, 0, 0], unit([R(-.06, .06), 1, R(-.06, .06)]), .27, .024, 0);
	const top = Math.max(...seg.map(s => s[1][1])); let reach = 0;
	for (const s of seg) { s[0] = s[0].map(v => v / top); s[1] = s[1].map(v => v / top); s[2] /= top; s[3] /= top; reach = Math.max(reach, Math.hypot(s[1][0], s[1][2])); }
	const sums = adder(seg.map(s => Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1], s[1][2] - s[0][2]) * ((s[2] + s[3]) / 2 + .0022))), all = sums[sums.length - 1];
	const ends = seg.filter(s => s[4] >= deep - 1);
	return { r: reach * .8, reach, dot({ R, G }, leaves, full) {
		if (R() < leaves) {                          // a leaf near the end of a twig
			const s = ends[Math.floor(R(0, ends.length))], u = R(), p = s[0].map((v, i) => v + (s[1][i] - v) * u + G() * .016);
			return [p[0], p[1] - Math.abs(G()) * .012, p[2], R(.35, 1), p[1] * .8, 0, 0, 0];
		}
		const [a, b, ra, rb, depth] = seg[pick(sums, R(0, all))], u = R(), d = unit(b.map((v, i) => v - a[i])), h = a[1] + (b[1] - a[1]) * u;
		const e = unit(Math.abs(d[1]) < .9 ? [-d[2], 0, d[0]] : [d[1], -d[0], 0]), f = [d[1] * e[2] - d[2] * e[1], d[2] * e[0] - d[0] * e[2], d[0] * e[1] - d[1] * e[0]];
		const t = R(0, 6.283), n = e.map((v, i) => v * Math.cos(t) + f[i] * Math.sin(t));
		const furrow = depth < 3 ? Math.sin(t * 11 + Math.sin(h * 70) * 1.3 + Math.sin(h * 23 + t * 2)) : 0;      // the bark
		const r = (ra + (rb - ra) * u) * (1 + .07 * furrow) * (depth ? 1 : 1 + 1.1 * Math.exp(-h * 26) * (1 + .35 * Math.sin(t * 5 + 1)));      // the roots spread
		const p = a.map((v, i) => v + (b[i] - v) * u + n[i] * r), light = full ? .78 + .26 * furrow : .3 + .13 * depth * R(.5, 1);
		return [p[0], p[1], p[2], light, depth > 2 ? h * .16 * (depth - 2) : 0, n[0], n[1], n[2]];
	} };
}
const SPRUCE = [11, 12, 13, 14, 15, 16].map(spruce), BRANCHING = [21, 22, 23, 24, 25].map(s => branching(s, 4));

/* ---- the scenes. Clearing: thick at the sides, the bear in the open. Tree: one branching tree, the forest all round it. */
const MIDDLE = { x: 0, z: 0, y: land(0, 0), H: 11.5, big: true };
function plant({ round, strip, small }) {
	const { R } = dice(20111108), out = [], bearHome = round ? [-3.3, -2.6] : strip ? [6.2, 19] : [2.7, 12.4];
	for (let tries = 0, most = small ? 130 : round ? 240 : 230; tries < 7000 && out.length < most; tries++) {
		let x, z, near;
		if (round) { near = 15 + 45 * Math.pow(R(), .85); const a = R(0, 6.283); x = Math.sin(a) * near; z = Math.cos(a) * near; }
		else {
			z = near = 6 + 70 * Math.pow(R(), .8); x = R(-1, 1) * (5 + z * (strip ? 1.25 : .95));
			const path = Math.abs(x - (strip ? 3 : 1.2) - 2.2 * Math.sin(z * .07));
			if (z < 24 && path < (strip ? 9 : 4.6) - z * .06) continue;
			if (!strip && z < 26 && x < 0 && x > -z * .8) continue;                       // air behind the form
			if (Math.abs(x - bearHome[0] * z / bearHome[1]) < 1.9 && z < 27) continue;    // nothing in front of or close behind the bear
		}
		if (out.some(o => Math.hypot(o.x - x, o.z - z) < 1.7 + near * .012)) continue;
		out.push({ x, z, near, y: land(x, z), turn: R(0, 6.283), tall: R(), slim: R(.95, 1.25), roll: R(), kind: Math.floor(R(0, 30)), seed: tries * 7919 });
	}
	return { trees: out, bearHome };
}
const CLOSE = 24;                                    // metres; nearer trees get extra dots, as they fill more of the picture
/* One order: the scene, the settings, and how many of the dots this device gets (amount, 1 = all). */
function make(job) {
	const start = performance.now(), forest = cloud(7), { round, small, amount } = job, a = amount * (small ? .5 : 1), { trees, bearHome } = plant(job), done = { trees, bearHome };
	for (const o of trees) {
		const leafy = o.roll < job.branching, kind = leafy ? BRANCHING[o.kind % 5] : SPRUCE[o.kind % 6], c = Math.cos(o.turn), s = Math.sin(o.turn), dots = dice(o.seed);
		o.H = leafy ? 8 + 5 * o.tall : 8 + 9 * o.tall; const wide = o.H * (leafy ? 1 : o.slim); o.r = wide * kind.r; o.branching = leafy;
		const n = 5200 * a * (Math.min(1, Math.pow(17 / o.near, 1.15) + .1) * job.far + Math.max(0, Math.pow(CLOSE / o.near, 1.9) - 1) * job.near) * (leafy ? 1.25 : 1);
		for (let i = 0; i < n; i++) { const p = kind.dot(dots, job.leaves * .6); forest.put(o.x + (p[0] * c - p[2] * s) * wide, o.y + p[1] * o.H, o.z + (p[0] * s + p[2] * c) * wide, p[3], p[4], TREE, dots.R()); }
	}
	{	/* the ground, scanned in rings as such a device does it, and some undergrowth */
		const { R, G } = dice(5), n = (round ? 170000 : 90000) * a * job.far, more = 110000 * a * job.near;
		for (let i = 0; i < n + more; i++) {
			const extra = i >= n, k = round ? Math.floor(R(0, extra ? 112 : 150)) : Math.floor(Math.pow(R(), .8) * (extra ? 56 : 104));
			const ring = (round ? .32 : 2.4) * Math.pow(1.034, k + (extra ? R() : 0)), t = round ? R(0, 6.283) : R(-1.05, 1.05), g = .012 * ring;
			const x = Math.sin(t) * ring + G() * g * .5, z = Math.cos(t) * ring + G() * g * .5, tuft = R() < .25 ? Math.pow(R(), 2.2) * .4 : 0;
			forest.put(x, land(x, z) + tuft, z, .24 + tuft + R(0, .3), tuft * .5, GROUND, R());
		}
	}
	done.forest = forest.mixed();
	if (round) {
		const big = cloud(10), kind = branching(39, 5), dots = dice(3), H = MIDDLE.H; MIDDLE.r = kind.reach * H * .85; trees.push(MIDDLE);
		for (let i = (small ? 70000 : 190000) * Math.min(1, amount * 1.5) * (.4 + .6 * job.near); i > 0; i--) { const p = kind.dot(dots, job.leaves * .45, true); big.put(MIDDLE.x + p[0] * H, MIDDLE.y - .05 + p[1] * H, MIDDLE.z + p[2] * H, p[3], p[4], BARK, dots.R(), p[5], p[6], p[7]); }
		done.big = big.mixed();
	}
	if (job.bear) done.bear = makeBear((small ? 70000 : 160000) * job.bear);
	done.ms = Math.round(performance.now() - start); return done;
}
/* ---- the bear: rounded bodies joined together, dots only on the outside that faces us */
function makeBear(count) {
	const { R } = dice(99), out = cloud(10);
	const E = [ // x y z  rx ry rz, how softly it melts into the rest
		[.12, 1.00, 0, .92, .46, .41, .3], [.74, .97, 0, .50, .50, .42, .3], [-.48, 1.03, 0, .50, .46, .40, .3], [-.98, 1.11, 0, .46, .29, .25, .24],
		[-1.38, 1.19, 0, .25, .205, .195, .12], [-1.61, 1.12, 0, .20, .115, .115, .1],
		[-1.25, 1.39, -.15, .06, .075, .04, .03], [-1.25, 1.39, .15, .06, .075, .04, .03],
		[-.74, .52, -.2, .16, .50, .15, .16], [-.82, .09, -.2, .22, .09, .14, .1], [-.28, .52, .2, .16, .50, .15, .16], [-.34, .09, .2, .22, .09, .14, .1],
		[.62, .52, .2, .20, .50, .16, .18], [.53, .09, .2, .23, .09, .14, .1], [1.02, .52, -.2, .19, .50, .16, .18], [.95, .09, -.2, .23, .09, .14, .1]];
	const field = (x, y, z) => { // distance to the skin, joints filled in
		let d = 9;
		for (const e of E) {
			const X = (x - e[0]) / e[3], Y = (y - e[1]) / e[4], Z = (z - e[2]) / e[5], k0 = Math.sqrt(X * X + Y * Y + Z * Z);
			const k1 = Math.sqrt(X * X / e[3] / e[3] + Y * Y / e[4] / e[4] + Z * Z / e[5] / e[5]), n = k0 * (k0 - 1) / (k1 || 1), h = Math.max(e[6] - Math.abs(d - n), 0) / e[6];
			d = Math.min(d, n) - h * h * e[6] * .25;
		}
		return d;
	};
	const slope = (x, y, z) => { const h = .004, a = field(x + h, y - h, z - h), b = field(x - h, y - h, z + h), c = field(x - h, y + h, z - h), d = field(x + h, y + h, z + h);
		const v = [a - b - c + d, -a - b + c + d, -a + b - c + d], l = Math.hypot(...v) || 1; return v.map(n => n / l); };
	const area = E.map(e => e[3] * e[4] + e[3] * e[5] + e[4] * e[5]), all = area.reduce((a, b) => a + b);
	E.forEach((e, i) => {
		for (let k = count * area[i] / all; k > 0; k--) {
			const w = R(-1, 1), a = R(0, 6.283), r = Math.sqrt(1 - w * w);
			let p = [e[0] + r * Math.cos(a) * e[3], e[1] + w * e[4], e[2] + r * Math.sin(a) * e[5]], m;
			if (field(...p) < -.13) continue;
			for (let j = 0; j < 2; j++) { m = slope(...p); const d = field(...p); p = p.map((v, n) => v - m[n] * d); }
			if (p[1] < 0) continue;
			const dark = p[0] < -1.755 || Math.hypot(p[0] + 1.475, p[1] - 1.245, (Math.abs(p[2]) - .15) * .5) < .034;
			const leg = i > 7 ? 1 + (i - 8 >> 1) + Math.min(.99, Math.max(0, (.88 - p[1]) / .88)) : 0, fur = R(0, .03);
			out.put(p[0] + m[0] * fur, p[1] + m[1] * fur - R(0, .02), p[2] + m[2] * fur, dark ? 0 : R(.72, 1.12), leg, BEAR, R(), m[0], m[1], m[2]);
		}
	});
	return out.mixed();
}
return { make, dice, land, MIDDLE };
}
const { make, dice, land, MIDDLE } = workshop();
let shown = opt.scene, trees = [], bearHome = [0, 12], buffers = {}, counts = { forest: 0, bear: 0, big: 0 }, madeIn = 0;
const grove = () => shown === 'tree';

const sh = (t, s) => { const o = gl.createShader(t); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw gl.getShaderInfoLog(o); return o; };
const pr = gl.createProgram();
gl.attachShader(pr, sh(gl.VERTEX_SHADER, `
attribute vec3 p, n; attribute vec4 a; uniform mat4 m; uniform float t, scan, px, day, size, mist, open, grow; uniform vec3 cam; varying vec4 c;
uniform vec4 lamp, hot, bear4; uniform vec4 wave[3]; uniform float force[3]; uniform vec3 step3;   // lantern: place, strength. tree: x z radius strength. bear: place, heading. wave: place, radius. step: phase, stride, touched
const vec3 MOON = vec3(-.5, .66, -.4), SKY = vec3(.72, .1, -.68);
void main() {
	bool bear = a.z > 1.5 && a.z < 2.5, bark = a.z > 2.5, ground = a.z > .5 && a.z < 1.5, tree = a.z < .5;
	vec3 q = p; float wind = sin(t * .55 + p.x * .22 + p.z * .15) + .4 * sin(t * 1.3 + p.x * .9);
	if (!bear) { q.x += wind * a.y * .085; q.y += wind * a.y * .02 * sin(t + a.w * 6.28); }
	float facing = 1., lit = a.x;
	if (bear) {                                           // legs, then turn, then place
		vec3 l = p; float leg = floor(a.y), w = fract(a.y);
		float f = step3.x * 6.2832 + (leg < 1.5 ? 1.57 : leg < 2.5 ? 4.71 : leg < 3.5 ? 3.14 : 0.);
		if (leg > .5) { l.x -= .33 * step3.y * w * sin(f); l.y += .13 * step3.y * w * w * max(0., cos(f)); }
		else l.y += step3.y * (.014 * sin(step3.x * 12.566) + .03 * smoothstep(-.9, -1.5, p.x) * sin(step3.x * 6.2832));
		float ch = cos(bear4.w), sh = sin(bear4.w);
		q = bear4.xyz + 1.32 * vec3(l.x * ch - l.z * sh, l.y, l.x * sh + l.z * ch);
		vec3 N = vec3(n.x * ch - n.z * sh, n.y, n.x * sh + n.z * ch);
		facing = step(-.12, dot(N, normalize(cam - q)));
		lit = a.x * (.13 + .10 * N.y + .16 * max(0., dot(N, SKY)) + 1.0 * max(0., dot(N, MOON)) * min(1., .45 + p.y * .6)) * (.72 + .5 * a.w);
	}
	if (bark) {
		bool leaf = dot(n, n) < .1;
		if (!leaf) { facing = step(-.15, dot(n, normalize(cam - q))); lit = a.x * (.17 + .08 * n.y + .22 * max(0., dot(n, SKY)) + .95 * max(0., dot(n, MOON))) * (.7 + .5 * a.w); }
		else lit = a.x * .62;
	}
	float hit = 0.;                                       // the shockwave: a shell of light. The dots it passes glow and jump
	for (int i = 0; i < 3; i++) if (force[i] > 0.) {
		vec3 o = q - wave[i].xyz; float l = length(o), w = l - wave[i].w; w /= w > 0. ? .3 + .015 * wave[i].w : .9 + .11 * wave[i].w; float r = force[i] * exp(-w * w);      // sharp in front, a glowing tail behind
		hit += r; if (!bear) q += o / max(l, .6) * r * .6 + vec3(0., r * .3, 0.);
	}
	float d = distance(q, cam); gl_Position = m * vec4(q, 1.);
	float seen = smoothstep(0., 1.6, scan - d), front = exp(-pow((scan - d) * .55, 2.)) * step(scan, 95.); front = min(1., front + hit * (bear ? .55 : 1.));
	float air = exp(-d * mist * (day > .5 ? .042 : .034));
	vec3 low, high, far;
	if (day > .5) { low = vec3(.10, .20, .18); high = vec3(.25, .40, .35); far = vec3(.70, .78, .76); }
	else { low = vec3(.10, .34, .29); high = vec3(.86, .98, .90); far = vec3(.17, .39, .41); }
	vec3 col = mix(low, high, lit * sqrt(lit));
	if (ground) col = day > .5 ? vec3(.42, .50, .44) : mix(vec3(.10, .27, .22), vec3(.58, .86, .68), a.x);
	if (bark) col = day > .5 ? mix(vec3(.07, .13, .12), vec3(.46, .56, .50), min(lit, 1.)) : mix(vec3(.035, .13, .12), vec3(.90, .97, .90), min(lit, 1.));
	if (bear) col = day > .5 ? mix(vec3(.36, .42, .45), vec3(1.), sqrt(min(lit, 1.))) : mix(vec3(.10, .17, .22), vec3(1., .985, .94), min(lit, 1.));
	else col = mix(far, col, bark ? min(1., air * 1.35) : air);
	col = mix(col, day > .5 ? vec3(.80, .38, .08) : vec3(1., .80, .50), front * .8);
	col = mix(col, day > .5 ? vec3(.86, .36, .02) : vec3(1., .74, .36), min(1., hit) * (bear ? .35 : .85));
	float alpha = bear || bark ? 1. : (day > .5 ? .25 + .75 * air : .22 + .78 * air * (.5 + .5 * a.x)); alpha = max(alpha, front);
	vec3 to = q - lamp.xyz, away = lamp.xyz - cam; float near = min(1., lamp.w * 1.7 * exp(-dot(to, to) / (4.5 + .028 * dot(away, away))));
	float own = hot.w * (tree || bark ? 1. : 0.) * (1. - smoothstep(hot.z * .8, hot.z * 1.15, distance(q.xz, hot.xy)));
	float warm = clamp(max(near, own * .85) + (bear ? step3.z * .35 : 0.), 0., 1.);
	vec3 glow = day > .5 ? mix(vec3(.62, .28, .03), vec3(.80, .42, .08), a.x) : mix(vec3(.80, .42, .14), vec3(1., .87, .62), a.x);
	if (bear) glow = day > .5 ? vec3(1., .86, .62) * (.45 + .55 * lit) : vec3(1., .84, .58) * (.25 + .85 * lit);
	if (bark) glow = day > .5 ? vec3(.80, .42, .08) * (.5 + .5 * lit) : vec3(1., .80, .50) * (.18 + .95 * min(lit * 1.3, 1.));
	col = mix(col, glow, warm * (bear ? .7 : bark ? .85 : .92)); alpha = max(alpha, warm);
	if (tree && open > 0.) alpha *= smoothstep(open * .62, open * .92, d);      // the 3D view: nothing stands between us and the tree
	c = vec4(col, alpha * seen * facing);
	float s = bear ? .0165 : bark ? .0185 : ground ? .013 * mix(.55, 1., smoothstep(2., 13., d)) : .021 * mix(.62, 1., smoothstep(8., 24., d));
	gl_PointSize = clamp(s * size * px / gl_Position.w * (.75 + .5 * a.w) * (1. + front * .7 + warm * .45), 1., (bear || bark ? 8. : 7.) * max(size, .6));
	if (bear) gl_PointSize = max(gl_PointSize, min(.030 * grow * px / gl_Position.w, 9.));     // the bear keeps its skin closed
	if (bark && a.y == 0. && dot(n, n) > .1) gl_PointSize = max(gl_PointSize, min(.023 * grow * px / gl_Position.w, 9.));      // and the trunk its bark
	if (gl_Position.w * px == 0.) gl_PointSize = 1.;
}`));
gl.attachShader(pr, sh(gl.FRAGMENT_SHADER, `precision mediump float; varying vec4 c;
void main() { vec2 r = gl_PointCoord - .5; if (dot(r, r) > .25 || c.a < .02) discard; gl_FragColor = c; }`));
gl.linkProgram(pr); gl.useProgram(pr);
const loc = {}; for (const n of ['m', 't', 'scan', 'px', 'day', 'cam', 'lamp', 'hot', 'bear4', 'step3', 'size', 'mist', 'open', 'grow', 'wave', 'force']) loc[n] = gl.getUniformLocation(pr, n);
const A = {}; for (const n of ['p', 'a', 'n']) A[n] = gl.getAttribLocation(pr, n);
function dots(name, stride, count) {
	if (!count) return;
	gl.bindBuffer(gl.ARRAY_BUFFER, buffers[name]);
	gl.enableVertexAttribArray(A.p); gl.vertexAttribPointer(A.p, 3, gl.FLOAT, false, stride, 0);
	gl.enableVertexAttribArray(A.a); gl.vertexAttribPointer(A.a, 4, gl.FLOAT, false, stride, 12);
	if (stride > 28) { gl.enableVertexAttribArray(A.n); gl.vertexAttribPointer(A.n, 3, gl.FLOAT, false, stride, 28); } else gl.disableVertexAttribArray(A.n);
	gl.drawArrays(gl.POINTS, 0, count);
}
gl.enable(gl.DEPTH_TEST); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
/* ---- fireflies and the shockwave. The fireflies are few, so they are moved here and not on the chip: each has a home between
 * the trees, some come to the lantern, and a wave throws them. They fade out with the wind, so at rest there is still nothing to draw. */
const flyer = gl.createProgram();
gl.attachShader(flyer, sh(gl.VERTEX_SHADER, `attribute vec4 f; uniform mat4 m; uniform float px; varying float b;
	void main() { gl_Position = m * vec4(f.xyz, 1.); b = f.w; gl_PointSize = clamp(.24 * px / gl_Position.w, 7., 60.); if (b < .01) gl_Position = vec4(2., 2., 2., 1.); }`));
gl.attachShader(flyer, sh(gl.FRAGMENT_SHADER, `precision mediump float; varying float b;
	void main() { float d = length(gl_PointCoord - .5) * 2.; if (d > 1.) discard; float core = smoothstep(.26, .06, d), halo = pow(1. - d, 2.6) * .5;
		gl_FragColor = vec4(mix(vec3(.72, .95, .28), vec3(1., 1., .74), core), (core + halo) * b); }`));
gl.linkProgram(flyer);
const flyAt = { f: gl.getAttribLocation(flyer, 'f'), m: gl.getUniformLocation(flyer, 'm'), px: gl.getUniformLocation(flyer, 'px') }, flyBuffer = gl.createBuffer();
let flies = [], flyData = new Float32Array(0), nest = '';
const SHARE = { full: 1, medium: .75, light: .5, picture: 0 }, LASTS = 2.3, waves = [];      // seconds a wave lasts; three at most
function hatch() {                                  // only when their number or the scene has changed
	const count = opt.flies === 'on' && !day && !still ? Math.round(opt.swarm * SHARE[level] * (strip ? .4 : 1)) : 0, now = [count, shown].join(); if (now === nest) return; nest = now;
	const { R } = dice(4242); flies = [];
	for (let i = 0; i < count; i++) {
		let x, z; if (grove()) { const a = R(0, 6.283), r = R(1.5, 9); x = Math.sin(a) * r; z = Math.cos(a) * r; } else { z = strip ? R(9, 30) : 5.5 + 21 * Math.pow(R(), 1.3); x = R(-1, 1) * z * (strip ? 1 : .8); }
		const y = land(x, z) + (grove() ? R(.4, 6.5) : R(.35, strip ? 3.4 : 3.2));
		flies.push({ home: [x, y, z], at: [x, y, z], v: [0, 0, 0], a: [R(.5, 1.1), R(.4, .9), R(.5, 1.1)], p: [R(0, 6.28), R(0, 6.28), R(0, 6.28)], blink: R(.9, 1.7), phase: R(0, 6.28), keen: R() < .6, ring: R(.7, 2.4), turn: R(0, 6.28), spin: R(-.9, .9), flash: 0 });
	}
	flyData = new Float32Array(count * 4);
}
function fly(dt) {
	hatch(); const go = dt * Math.min(1, speed * 1.5), lit = lamp.power > .15;
	flies.forEach((f, i) => {
		let to = f.home, pull = .22; f.turn += f.spin * go;
		if (lit && f.keen && Math.hypot(lamp.at[0] - f.at[0], lamp.at[2] - f.at[2]) < 11) { to = [lamp.at[0] + Math.cos(f.turn) * f.ring, Math.max(land(lamp.at[0], lamp.at[2]) + .3, lamp.at[1] + Math.sin(f.turn * 1.3 + f.phase) * f.ring * .6), lamp.at[2] + Math.sin(f.turn) * f.ring]; pull = .9; }
		for (let k = 0; k < 3; k++) { f.v[k] += ((to[k] - f.at[k]) * pull + Math.sin(clock * f.a[k] + f.p[k]) * (k === 1 ? .5 : 1.1) - f.v[k] * 1.1) * go; f.at[k] += f.v[k] * go; }
		f.at[1] = Math.max(land(f.at[0], f.at[2]) + .15, f.at[1]);
		for (const w of waves) { const o = f.at.map((v, k) => v - w.at[k]), l = Math.hypot(...o) || 1; if (l > w.was && l <= w.r) { f.v = f.v.map((v, k) => v + o[k] / l * 7 * w.force + (k === 1 ? 1.6 * w.force : 0)); f.flash = 1; } }
		f.flash *= Math.exp(-dt * 1.3);
		const pulse = Math.pow(Math.max(0, Math.sin(clock * f.blink + f.phase)), 2);
		flyData.set([f.at[0], f.at[1], f.at[2], Math.min(1, pulse * .9 + .08 + f.flash) * Math.min(1, speed * 1.6)], i * 4);
	});
}
/* The wave starts where a tree or the ground was touched. It runs out fast, then slower, and is gone after LASTS seconds. A tree gives a strong one, the ground a weaker one. */
function strike(e) {
	if (page(e) || moved > 5 || still || !moves() || !opt.wave) return;
	feel(e); const hit = pointer && place(); if (!hit || !hit.what) return;
	const tree = hit.what.H, at = tree ? [hit.what.x, hit.at[1], hit.what.z] : hit.at.slice();
	waves.push({ at, age: 0, r: 0, was: 0, full: opt.wave * (tree ? 1 : .55), force: 0 }); if (waves.length > 3) waves.shift(); busy = performance.now(); wake();
}
function spread(dt) {
	for (const w of waves) { w.age += dt; w.was = w.r; w.r = 30 * (1 - Math.exp(-w.age * .95)); w.force = w.full * Math.max(0, 1 - Math.pow(w.age / LASTS, 2)) * 1.15; }
	while (waves.length && waves[0].age > LASTS) waves.shift(); if (waves.length) busy = performance.now();
}
function drawFlies(m, px) {
	if (!flies.length || day) return;
	gl.useProgram(flyer); gl.bindBuffer(gl.ARRAY_BUFFER, flyBuffer); gl.bufferData(gl.ARRAY_BUFFER, flyData, gl.DYNAMIC_DRAW); gl.enableVertexAttribArray(flyAt.f); gl.vertexAttribPointer(flyAt.f, 4, gl.FLOAT, false, 16, 0);
	gl.uniformMatrix4fv(flyAt.m, false, m); gl.uniform1f(flyAt.px, px); gl.blendFunc(gl.SRC_ALPHA, gl.ONE); gl.depthMask(false);
	gl.drawArrays(gl.POINTS, 0, flies.length); gl.depthMask(true); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); gl.useProgram(pr);
}
/* day and night can change while the page is open */
let day = false;
const system = matchMedia('(prefers-color-scheme: dark)');
let sky = '';                                       // the canvas takes the page's own colour (--water)
const daylight = () => {
	const theme = root.dataset.theme, d = theme ? theme !== 'dark' : !system.matches, c = getComputedStyle(cv).backgroundColor;
	if (d === day && c === sky) return; day = d; sky = c; version++; wake();
};
const ground = () => { const v = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)/.exec(sky); return v ? v.slice(1).map(n => n / 255) : day ? [.835, .878, .866] : [.020, .047, .047]; };
new MutationObserver(daylight).observe(root, { attributes: true, attributeFilter: ['data-theme', 'data-look', 'class', 'style'] });
system.addEventListener('change', daylight);

/* ---- the camera. In the 3D view it goes round the tree: drag to turn, wheel to come closer. */
const orbit = { yaw: opt.yaw, pitch: .1, dist: opt.dist, by: 0 };
let eye = [0, 1.75, 0], X, Y, F, zoom = 2, as = 1, shift = 0;
function look(w, h) {
	const wide = w / h > 1, n = .3, far = 160; as = w / h;
	zoom = strip ? Math.max(1.6, as / 1.12) : 1 / Math.tan(wide ? .46 : .56);
	let pitch = strip ? .52 / zoom : wide ? .125 : .2, aim = !strip && !wide ? Math.atan2(bearHome[0] - .2, bearHome[1]) : 0;
	if (grove()) { pitch = orbit.pitch; aim = orbit.yaw; }
	const c = Math.cos(pitch), s = Math.sin(pitch), ca = Math.cos(aim), sa = Math.sin(aim);
	X = [ca, 0, -sa]; F = [sa * c, s, ca * c]; Y = [-sa * s, c, -ca * s];
	if (grove()) { const mid = MIDDLE.H * .43, back = orbit.dist * (wide ? 1 : 1.25); eye = [MIDDLE.x - F[0] * back, Math.max(land(-F[0] * back, -F[2] * back) + .5, mid - F[1] * back), MIDDLE.z - F[2] * back]; shift = wide ? .2 : 0; }
	else { eye = [0, strip ? 1.1 : 1.75, 0]; shift = 0; }
	const back = v => -(v[0] * eye[0] + v[1] * eye[1] + v[2] * eye[2]), A = (far + n) / (far - n), D = -2 * far * n / (far - n), f = zoom;
	return [f / as * X[0] + shift * F[0], f * Y[0], A * F[0], F[0], f / as * X[1] + shift * F[1], f * Y[1], A * F[1], F[1], f / as * X[2] + shift * F[2], f * Y[2], A * F[2], F[2],
		f / as * back(X) + shift * back(F), f * back(Y), A * back(F) + D, back(F)];
}
/* What does the pointer touch? Its line of sight against the bear, the trees and the ground. */
function touch(nx, ny) {
	// A pointer event can reach the welcome screen before the first draw.
	if (!F) look(cv.clientWidth || 1, cv.clientHeight || 1);
	const v = [0, 1, 2].map(i => F[i] + X[i] * (nx - shift) * as / zoom + Y[i] * ny / zoom), hh = v[0] * v[0] + v[2] * v[2];
	let t = grove() ? 34 : 28, what = null, power = .45;        // the sky: a weak light among the far trees
	if (v[1] < -.004) { const g = -(eye[1] + .1) / v[1]; if (g < 70) { t = g; what = 'ground'; power = 1; } }
	const pass = (o, y0) => { const k = ((o.x - eye[0]) * v[0] + (o.z - eye[2]) * v[2]) / hh; return [k, eye[1] + v[1] * k - y0, Math.hypot(o.x - eye[0] - v[0] * k, o.z - eye[2] - v[2] * k)]; };
	const open = grove() ? orbit.dist * .75 : 1;
	for (const o of trees) {
		const [k, h, side] = pass(o, o.y), y = h / o.H, r = o.big || o.branching ? (y > .22 ? o.r * Math.min(1, 1.25 * Math.sqrt(1.02 - y)) : .5) : o.r * Math.pow(Math.max(0, 1 - y), .7) + .15;
		if (k > (o.big ? 1 : open) && k < t && y > 0 && y < 1 && side < r) { t = k; what = o; power = 1; }
	}
	const [k, y, side] = pass(bear, bear.y);
	if (k > 1 && k < t + 1 && y > 0 && y < 2.1 && side < 1.7) { t = k - .6; what = bear; power = 1; }
	return { at: v.map((n, i) => eye[i] + n * t), what, power };
}

/* ---- the bear's walk */
const bear = { x: 0, z: 0, y: 0, turn: .3, phase: .1, go: 0, to: null, rest: 1.5, touched: 0 }, luck = dice(Date.now() | 0).R;
const home = () => { bear.x = bearHome[0]; bear.z = bearHome[1]; bear.y = land(...bearHome); bear.turn = grove() ? 2.75 : strip ? .2 : .34; root.dataset.scene = opt.scene; bear.to = null; bear.go = 0; };
const NEAR = 9.5;                                               // never so close that its dots come apart
const spot = () => grove() ? [luck(-8, 8), luck(-8, 8)] : strip ? [luck(1, 15), luck(14, 25)] : [luck(.4, 7.5), luck(10, 19)];
const free = (x, z) => trees.every(o => Math.hypot(o.x - x, o.z - z) > 1.9);
function walk(dt) {
	if (opt.bear === 'walks' && !bear.to && !idle && (bear.rest -= dt) < 0)
		for (let i = 0; i < 40 && !bear.to; i++) { const [x, z] = spot(); if (free(x, z) && Math.hypot(x - bear.x, z - bear.z) > 3) bear.to = [x, z]; }
	let pace = 0, turning = 0;
	if (bear.to) {
		let dx = bear.to[0] - bear.x, dz = bear.to[1] - bear.z; const left = Math.hypot(dx, dz); dx /= left; dz /= left;
		for (const o of trees) { const ox = bear.x - o.x, oz = bear.z - o.z, d = Math.hypot(ox, oz); if (d < 2.6) { const push = (2.6 - d) * .9 / d; dx += ox * push - oz * push * .6; dz += oz * push + ox * push * .6; } }
		let diff = Math.atan2(-dz, -dx) - bear.turn; diff = Math.atan2(Math.sin(diff), Math.cos(diff));
		turning = Math.sign(diff) * Math.min(Math.abs(diff) * 1.6, .75); bear.turn += turning * dt;
		pace = Math.max(0, Math.cos(diff)) ** 2 * Math.min(1, left);
		if (left < .25) { bear.to = null; bear.rest = luck(3, 8); }
	}
	bear.go += (Math.max(pace, Math.abs(turning) * .6) - bear.go) * Math.min(1, dt * 3);
	const v = .78 * bear.go * (pace > .02 ? pace / Math.max(pace, .3) : 0);
	bear.x -= Math.cos(bear.turn) * v * dt; bear.z -= Math.sin(bear.turn) * v * dt;
	bear.y += (land(bear.x, bear.z) - bear.y) * Math.min(1, dt * 4); bear.phase = (bear.phase + dt * .29 * (.25 + .75 * bear.go) * (bear.go > .02)) % 1;
}

/* ---- the light that follows the pointer (or the finger), and turning the 3D view */
const lamp = { at: [0, 1, 20], power: 0, hot: null, heat: 0 };
let pointer = null, grab = null;
const page = e => e.target.closest && e.target.closest('a, button, summary, label, input, select, textarea, form, dialog, [contenteditable], .forestbox, .sheet, [data-over-forest]');
/* The strip stays where it is when a page is scrolled. Under a sheet that has slid over it, it doesn't feel the pointer. */
const covered = e => { if (strip && scrollY > 8 && e.target.closest) for (let n = e.target; n && n !== document.body; n = n.parentElement) if (!/^(transparent|rgba\(0, 0, 0, 0\))$/.test(getComputedStyle(n).backgroundColor)) return true; return false; };
const feel = e => { pointer = [e.clientX, e.clientY]; if (inside() && covered(e)) pointer = null; };
if (strip) addEventListener('scroll', () => { pointer = null; }, { passive: true });
const inside = () => { const b = cv.getBoundingClientRect(); return pointer && pointer[1] < b.bottom && pointer[1] >= b.top; };
let busy = 0;                                       // when somebody last moved something: then pictures come faster
addEventListener('pointermove', e => {
	feel(e); if (inside()) { busy = performance.now(); wake(); }
	if (!grab) return;
	const dx = e.clientX - grab.x, dy = e.clientY - grab.y; grab.far += Math.abs(dx) + Math.abs(dy); grab.x = e.clientX; grab.y = e.clientY;
	if (grab.far > 5) { orbit.yaw += dx * .006; orbit.by = dx * .006 * 30; orbit.pitch = Math.min(.22, Math.max(-1.1, orbit.pitch - dy * .004)); }
});
addEventListener('pointerdown', e => { feel(e); if (inside()) { busy = performance.now(); wake(); } grab = !page(e) && grove() ? { x: e.clientX, y: e.clientY, far: 0 } : null; moved = 0; });
let moved = 0;
for (const n of ['pointerup', 'pointercancel']) addEventListener(n, () => { moved = grab ? grab.far : 0; grab = null; });
addEventListener('wheel', e => { if (!page(e) && grove()) { orbit.dist = Math.min(26, Math.max(5, orbit.dist * Math.exp(e.deltaY * .001))); busy = performance.now(); wake(); } }, { passive: true });
document.addEventListener('pointerleave', () => { pointer = null; });
addEventListener('pointerup', e => { if (e.pointerType === 'touch') setTimeout(() => { pointer = null; }, 1500); });      // a finger leaves no lantern behind
const place = () => { const b = cv.getBoundingClientRect(), x = (pointer[0] - b.left) / b.width, y = (pointer[1] - b.top) / b.height; return x < 0 || x > 1 || y < 0 || y > 1 ? null : touch(x * 2 - 1, 1 - y * 2); };
function shine(dt) {
	const hit = pointer && opt.light !== 'off' ? place() : null, e = 1 - Math.exp(-dt * 9);
	if (hit && lamp.power < .02) lamp.at = hit.at.slice();
	if (hit) lamp.at = lamp.at.map((v, i) => v + (hit.at[i] - v) * e);
	lamp.power += ((hit && opt.light === 'lantern' ? hit.power : 0) - lamp.power) * e;
	const tree = hit && opt.light === 'tree' && hit.what && hit.what.H ? hit.what : null;
	if (tree && tree !== lamp.hot && lamp.heat < .15) lamp.hot = tree;
	lamp.heat += ((tree && tree === lamp.hot ? 1 : 0) - lamp.heat) * (1 - Math.exp(-dt * 12));
	bear.touched += ((hit && hit.what === bear ? 1 : 0) - bear.touched) * e;
	if (!grab) { orbit.yaw += orbit.by * dt; orbit.by -= orbit.by * Math.min(1, dt * 2.5); if (Math.abs(orbit.by) < .002) orbit.by = 0; }
}
addEventListener('click', strike);
addEventListener('click', e => {
	if (opt.bear !== 'click' || page(e) || moved > 5) return;
	feel(e); const hit = pointer && place(); if (!hit) return;
	let [x, , z] = hit.at;
	const fit = () => { if (grove()) { const l = Math.hypot(x, z); if (l > 11) { x *= 11 / l; z *= 11 / l; } } else { z = Math.min(26, Math.max(NEAR, z)); x = Math.max(-z * .8, Math.min(z * .8, x)); } };
	fit(); for (let i = 0; i < 80 && !free(x, z); i++) { x += luck(-.7, .7); z += luck(-.7, .5); fit(); }
	bear.to = [x, z]; busy = performance.now(); wake();
});

function draw(t, scan) {
	const dpr = Math.min(devicePixelRatio || 1, LEVELS[level].dpr), w = Math.round(cv.clientWidth * dpr), h = Math.round(cv.clientHeight * dpr);
	if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
	const m = look(w, h), hot = lamp.hot;
	gl.viewport(0, 0, w, h); gl.clearColor(...ground(), 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
	gl.uniformMatrix4fv(loc.m, false, m); gl.uniform1f(loc.t, t); gl.uniform1f(loc.scan, scan); gl.uniform1f(loc.day, day ? 1 : 0); gl.uniform3fv(loc.cam, eye);
	gl.uniform1f(loc.mist, opt.mist); gl.uniform1f(loc.open, grove() ? orbit.dist : 0);
	const px = Math.min(zoom, 2.6) * h * .5 * 1.55 * (strip ? 2.6 : 1); gl.uniform1f(loc.px, px);
	gl.uniform4fv(loc.wave, [0, 1, 2].flatMap(i => waves[i] ? [...waves[i].at, waves[i].r] : [0, 0, 0, 0])); gl.uniform1fv(loc.force, [0, 1, 2].map(i => waves[i] ? waves[i].force : 0));
	gl.uniform4f(loc.lamp, ...lamp.at, lamp.power); gl.uniform4f(loc.hot, hot ? hot.x : 0, hot ? hot.z : 0, hot ? hot.r : 1, lamp.heat);
	gl.uniform4f(loc.bear4, bear.x, bear.y, bear.z, bear.turn); gl.uniform3f(loc.step3, bear.phase, Math.min(1, bear.go * 1.15), bear.touched);
	for (const name of ['bear', 'big', 'forest']) { const g = grow[name] * bigger; gl.uniform1f(loc.size, opt.size * g); gl.uniform1f(loc.grow, g); dots(name, name === 'forest' ? 28 : 40, counts[name]); }
	drawFlies(m, px);
}

/* ---- orders to the workshop, one at a time. A draft is a quick first build with few dots; all the dots follow by themselves.
 * A build with few dots is always let finish, so that something new keeps appearing while a slider moves. A big one is
 * dropped as soon as there is a newer order. "level" is what the device shall get, grow what the dots on the screen were made for. */
const FEW = LEVELS.light.amount, grow = { forest: 1, big: 1, bear: 1 };
let worker = null, code = '', running = null, next = null, later = 0, slid = -1e3, measuring = false, bearAmount = 0, startedIn = 0, version = 0;
function arrived(done) {
	const newScene = shown !== done.scene || !counts.bear;
	for (const name of ['forest', 'big', 'bear']) {
		if (name === 'bear' && !done.bear) continue;
		const data = done[name], width = name === 'forest' ? 7 : 10; counts[name] = data ? data.length / width : 0; if (!data) continue;
		if (!buffers[name]) buffers[name] = gl.createBuffer(); grow[name] = LEVELS[done.as].grow;
		gl.bindBuffer(gl.ARRAY_BUFFER, buffers[name]); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
	}
	({ trees, bearHome } = done); shown = done.scene; madeIn = done.ms; if (done.bear) bearAmount = done.bearAmount; lamp.hot = null; lamp.heat = 0;
	if (newScene) home();
	version++; cv.classList.add('on'); if (newScene) busy = performance.now(); wake();      // a scene that has just come up gets its time, however late the page was
	if (!startedIn) startedIn = Math.round(performance.now() - began);
	const n = next; next = null; if (n) return start(...n);
	if (measuring) { measuring = false; setLevel(choose()); if (running) return; }
	if (done.draft) later = setTimeout(start, Math.max(0, slid + 300 - performance.now()));      // while a slider moves, all the dots wait for it to rest
}
function order(draft, usual) {
	clearTimeout(later); later = 0;
	if (running && running.few) { next = [draft, usual]; return; }
	if (running && worker) { worker.terminate(); worker = null; }
	start(draft, usual);
}
/* usual: the draft gets no more than the delivered density, so that it comes up fast whatever the sliders say */
function start(draft, usual) {
	later = 0; draft = !!draft && LEVELS[level].amount > FEW;
	const as = draft ? 'light' : level, amount = LEVELS[as].amount * part, wantBear = Math.min(1, amount * 1.6);
	const job = { scene: opt.scene, round: opt.scene === 'tree', strip, small, amount, bear: wantBear === bearAmount || draft && counts.bear ? 0 : wantBear };
	for (const k of ['near', 'far', 'branching', 'leaves']) job[k] = usual && draft && (k === 'near' || k === 'far') ? Math.min(opt[k], first[k]) : opt[k];
	const finish = done => { running = null; arrived(Object.assign(done, { scene: job.scene, bearAmount: wantBear, as, draft })); };
	running = { few: LEVELS[as].amount <= FEW };
	try {
		if (!code) code = URL.createObjectURL(new Blob([`const { make } = (${workshop})(); onmessage = e => { const d = make(e.data); postMessage(d, ['forest', 'big', 'bear'].filter(n => d[n]).map(n => d[n].buffer)); };`], { type: 'text/javascript' }));
		if (!worker) worker = new Worker(code);
		worker.onmessage = e => finish(e.data);
		worker.onerror = () => { worker = null; finish(make(job)); };
		worker.postMessage(job);
	} catch (e) { worker = null; finish(make(job)); }      // no workers here: then the page has to wait
}
/* ---- which quality? */
const renderer = (() => { const x = gl.getExtension('WEBGL_debug_renderer_info'); return String(x ? gl.getParameter(x.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)); })();
const noChip = /swiftshader|llvmpipe|softpipe|software|basic render/i.test(renderer);      // the processor would have to draw everything
const cost = n => { const px = new Uint8Array(4), a = performance.now(); for (let i = 0; i < n; i++) { draw(i, 1e3); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); } return (performance.now() - a) / n; };
function choose() {                                 // after the first few dots are there: how long does this device need for them?
	if (opt.quality !== 'auto') return opt.quality;
	if (noChip) return 'picture';
	let best = 1e3; for (let i = 0; i < 8; i++) best = Math.min(best, cost(1));       // the best of a few: the first ones only warm up
	const modest = small || (navigator.hardwareConcurrency || 8) <= 4 || (navigator.deviceMemory || 8) <= 2;
	return best < 7 && !modest ? 'full' : best < 16 ? 'medium' : 'light';               // if that was too hopeful, frame() goes one level down
}
function setLevel(next) {
	if (opt.quality === 'auto') store(session, 'auto', next);      // the next page starts with it at once
	if (next === level && counts.forest) return wake(); level = next; slow = LEVELS[level].gap; order();
}
/* Look anew what this device can take: few dots first, they are timed, then as many as it can. */
function measure() { if (noChip || opt.quality !== 'auto') { level = choose(); return order(true); } store(session, 'auto', null); level = 'light'; slow = LEVELS[level].gap; measuring = true; order(); }
const moves = () => !still && !LEVELS[level].calm;

/* ---- the loop. clock: the wind's own time; it runs slower and slower when nobody touches anything. */
let last = 0, slow = 40, before = '', clock = 0, speed = 1, idle = false, same = 0, awake = false;
function wake() { same = 0; if (awake || !counts.forest) return; awake = true; last = 0; requestAnimationFrame(frame); }
function frame(now) {
	if (!awake) return;
	requestAnimationFrame(frame);
	const l = LEVELS[level], want = now - busy < 1200 ? l.busy : l.gap;
	if (now - last < want - 4) return;
	const gap = last ? now - last : want, dt = Math.min(.1, gap / 1000); last = now; idle = now - busy > REST;
	speed += ((moves() && !idle ? 1 : 0) - speed) * Math.min(1, dt * 1.6); if (speed < .02 && (idle || !moves())) speed = 0;
	clock += dt * speed;
	if (opt.quality === 'auto' && moves() && !running && clock > 2 && gap < 1000) {        // too slow after all: one level down
		slow = slow * .95 + (gap - want) * .05; if (slow > 45 && level !== 'light') return setLevel({ full: 'medium', medium: 'light' }[level]);
	} else slow = 0;
	shine(dt); if (!still) walk(dt); spread(dt); fly(dt);
	const at = [version, clock.toFixed(3), lamp.at.map(v => v.toFixed(2)), lamp.power.toFixed(2), lamp.heat.toFixed(2), bear.x.toFixed(3), bear.z.toFixed(3), bear.turn.toFixed(3), bear.phase.toFixed(3), bear.touched.toFixed(2), orbit.yaw.toFixed(3), orbit.pitch.toFixed(3), orbit.dist.toFixed(2), cv.clientWidth, cv.clientHeight, waves.map(w => w.r.toFixed(2)), flies.length].join();
	if (at === before) { if (++same > 8 && !speed && !running) awake = false; return; }      // nothing new for a while: sleep until somebody touches it
	before = at; same = 0; FOREST.pictures++;
	draw(clock, strip || !moves() || clock > 4.5 ? 1e3 : 2 + 5 * clock + 4.2 * clock * clock);      // on the sign-in page the scan runs outwards once
}
window.FOREST = {
	waves, get flies() { return flies; }, opt, first, lamp, bear, orbit, noChip, pictures: 0, get level() { return level; }, get awake() { return awake; }, get dots() { return counts.forest + counts.bear + counts.big; }, get startedIn() { return startedIn; }, get madeIn() { return madeIn; }, get building() { return !!(running || later); },
	set(k, v) {
		if (LISTS[k]) { if (!LISTS[k].includes(v)) return; opt[k] = v; store(local, k, v); if (k === 'bear') bear.to = null; if (k === 'scene') order(true); if (k === 'quality') { if (v === 'auto') measure(); else { measuring = false; setLevel(v); } } }
		else if (NUM[k]) { v = Math.min(NUM[k][1], Math.max(NUM[k][0], +v)); if (!isFinite(v)) return; opt[k] = v; store(local, k, v); if (k === 'dist') orbit.dist = v; if (k === 'yaw') orbit.yaw = v; if (REBUILD[k]) { slid = performance.now(); order(true); } }
		else return;
		busy = performance.now(); version++; wake();
	}
};

/* ---- the small box with the choices: beside day and night, or in the corner of the sign-in page */
const say = s => asked.words && asked.words[s] || s, WORDS = {
	scene: ['Scene', 'Clearing', 'One tree, in 3D'], quality: ['Quality', 'Automatic', 'Full', 'Medium', 'Light', 'Still picture'],
	light: ['Light', 'Lantern', 'Whole tree', 'Off'], bear: ['Bear', 'Stands still', 'Walks around', 'Goes where you click'], flies: ['Fireflies', 'At night', 'None'] };
const make1 = (tag, props, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const drop = k => {
	const s = make1('select', {}, ...LISTS[k].map((value, i) => make1('option', { value, textContent: say(WORDS[k][i + 1]), selected: opt[k] === value })));
	s.addEventListener('change', () => { FOREST.set(k, s.value); note(); }); return make1('label', {}, make1('span', { textContent: say(WORDS[k][0]) }), s);
};
/* the fine knobs, as sliders under "Advanced", so you can find the values you like. "Copy settings" gives a line to tell us. */
const times = v => (v < 1 ? v.toFixed(2) : v.toFixed(1)) + '\u00d7', pct = v => Math.round(v * 100) + '%', metres = v => v.toFixed(1) + ' m', deg = v => Math.round(v * 57.3) + '\u00b0';
const KNOBS = [['size', 'Dot size', times], ['near', 'Density, close', times], ['far', 'Density, all over', times], ['branching', 'Branching trees', pct], ['leaves', 'Leaves on them', pct], ['mist', 'Mist', times], ['swarm', 'Fireflies', v => String(Math.round(v))], ['wave', 'Shockwave', times]];
if (!strip) KNOBS.push(['dist', 'One tree: distance', metres], ['yaw', 'One tree: turn', deg]);
const sliders = {};
const line = make1('input', { type: 'text', readOnly: true, className: 'words', 'aria-label': say('Your settings') });
const tell = () => line.value = Object.keys(NUM).filter(k => opt[k] !== first[k]).map(k => k + '=' + String(+(+opt[k]).toFixed(2))).join('&') || say('as delivered');
const slide = ([k, label, fmt]) => {
	const out = make1('output', {}), i = sliders[k] = make1('input', { type: 'range', min: NUM[k][0], max: NUM[k][1], step: NUM[k][2], value: opt[k] });
	i.show = () => out.textContent = fmt(+i.value); i.show();
	i.addEventListener('input', () => { i.show(); FOREST.set(k, i.value); tell(); });
	return make1('label', { className: 'slide' }, make1('span', {}, make1('span', { textContent: say(label) }), out), i);
};
/* Turning the tree by hand and the wheel change the view too: take that over into the sliders and the line. */
const follow = () => {
	if (!advanced.open || !grove()) return;
	for (const [k, v] of [['dist', orbit.dist], ['yaw', Math.atan2(Math.sin(orbit.yaw), Math.cos(orbit.yaw))]])
		if (Math.abs(v - opt[k]) > NUM[k][2] / 2) { opt[k] = v; store(local, k, v); sliders[k].value = v; sliders[k].show(); tell(); }
};
const copy = make1('button', { type: 'button', textContent: say('Copy settings') });
copy.addEventListener('click', async () => {
	follow(); line.select(); let ok = false;
	try { await navigator.clipboard.writeText(line.value); ok = true; } catch (e) { try { ok = document.execCommand('copy'); } catch (e) { /* then by hand: the line is marked */ } }
	copy.textContent = say(ok ? 'Copied' : 'Now press Ctrl+C'); setTimeout(() => copy.textContent = say('Copy settings'), ok ? 1500 : 5000);
});
const back = make1('button', { type: 'button', className: 'quiet', textContent: say('Start again') });
back.addEventListener('click', () => {      // forgotten, not written down: so this browser also gets values that are delivered later
	for (const k in NUM) { opt[k] = first[k]; store(local, k, null); if (sliders[k]) { sliders[k].value = first[k]; sliders[k].show(); } }
	orbit.dist = opt.dist; orbit.yaw = opt.yaw; orbit.by = 0; tell(); busy = performance.now(); version++; measure(); wake();
});
const advanced = make1('details', { className: 'advanced' }, make1('summary', { textContent: say('Advanced') }), make1('div', {}, ...KNOBS.map(slide), make1('div', { className: 'row' }, copy, back), line));
const box = make1('details', { className: 'forestbox' }, make1('summary', { textContent: say('Forest') }), make1('div', {}, ...Object.keys(mine).filter(k => k !== 'scene' || !strip).map(drop), make1('p', {}), advanced));
tell();
const note = () => { const i = LISTS.quality.indexOf(level); box.querySelector('p').textContent = opt.quality !== 'auto' ? '' : say(noChip ? 'This browser draws without a graphics chip, so it gets the still picture.' : 'Chosen for this device: %s').replace('%s', say(WORDS.quality[i + 1]).toLowerCase()); };
let following = 0;
box.addEventListener('toggle', () => { note(); clearInterval(following); if (box.open) { setTimeout(note, 900); follow(); following = setInterval(follow, 700); } });
document.addEventListener('click', e => { if (box.open && !box.contains(e.target)) box.open = false; });
box.addEventListener('keydown', e => { if (e.key === 'Escape' && box.open) { box.open = false; box.firstChild.focus(); } });
if (asked.box !== 'none') {                          // box: 'corner', 'none' or a selector for the place it goes into
	const where = asked.box && asked.box !== 'corner' ? document.querySelector(asked.box) : null;
	if (!where) box.classList.add('corner'); (where || document.body).append(box);
}

daylight(); addEventListener('resize', wake); document.addEventListener('visibilitychange', () => { if (!document.hidden) { busy = performance.now(); wake(); } });
/* First a few dots at once, then as many as this device can take. If it was measured on a page before, that isn't done again. */
const known = opt.quality === 'auto' ? store(session, 'auto') : opt.quality;
if (noChip && opt.quality === 'auto') level = 'picture'; else if (LEVELS[known]) level = known; else measuring = true;
order(level !== 'picture', true);
})();
