// The read-aloud toolbar. It runs as an extension page inside an iframe the
// content script places on the page, so its audio plays under the extension's
// policy, not the page's: a page CSP such as GitHub's media-src refuses the
// blob: audio a page-context player needs, silently. The page sees only the
// frame and the size / move / close notes posted to it below.
import { getSettings } from '../shared/settings.js';
import { fillVoices, showSpeed } from '../shared/voices.js';
import { base64ToBlob } from '../shared/api.js';

const sid = location.hash.slice(1);
const parentOrigin = (location.ancestorOrigins && location.ancestorOrigins[0]) || '*';
const tell = (type, extra = {}) => parent.postMessage({ nr: sid, type, ...extra }, parentOrigin);

const bar = document.querySelector('.bar');
const statusEl = bar.querySelector('.status');
const toggleBtn = bar.querySelector('[data-act="toggle"]');
const progress = bar.querySelector('.progress');
const voiceSel = bar.querySelector('[data-act="voice"]');
const speedIn = bar.querySelector('[data-act="speed"]');

// The frame is sized to the bar, plus room for its shadow.
new ResizeObserver(() => {
    const r = bar.getBoundingClientRect();
    tell('size', { w: 700, h: Math.ceil(r.height) + 16 });
}).observe(bar);
document.body.style.padding = '8px';

// Dragging: the content script moves the frame. Positions are absolute screen
// coordinates (the frame moves under the pointer, so frame coordinates would
// drift), and a pointer that outruns the frame lands on the content script's
// drag layer instead, which reports the same coordinates.
const handle = bar.querySelector('.handle');
let dragging = false;
handle.addEventListener('pointerdown', (e) => {
    dragging = true;
    handle.setPointerCapture(e.pointerId);
    tell('drag', { phase: 'start', sx: e.screenX, sy: e.screenY });
});
handle.addEventListener('pointermove', (e) => {
    if (dragging) tell('drag', { phase: 'move', sx: e.screenX, sy: e.screenY });
});
const endDrag = (e) => {
    if (!dragging) return;
    dragging = false;
    if (handle.hasPointerCapture(e.pointerId)) handle.releasePointerCapture(e.pointerId);
    tell('drag', { phase: 'end' });
};
handle.addEventListener('pointerup', endDrag);
handle.addEventListener('pointercancel', endDrag);

function showError(err) {
    bar.classList.add('error');
    toggleBtn.disabled = true;
    statusEl.textContent = String(err && err.message ? err.message : err);
    statusEl.title = statusEl.textContent;
}

async function synthesize({ sentences, voice, speed }) {
    const reply = await chrome.runtime.sendMessage({ type: 'read-aloud:synthesize', sid, sentences, voice, speed });
    if (!reply || !reply.ok) throw new Error((reply && reply.error) || 'TTS request failed');
    return base64ToBlob(reply.audio);
}

async function main() {
    const session = await chrome.runtime.sendMessage({ type: 'read-aloud:session', sid });
    if (!session) { tell('close'); return; }
    const { chunks } = session;
    const state = await getSettings();

    fillVoices(voiceSel, state.voice, true);
    speedIn.value = String(state.speed);
    showSpeed(speedIn, document.getElementById('speedVal'));

    const audio = new Audio();
    let url;
    let stopped = false;
    let paused = false;
    let ready = false;
    let index = 0;
    let next;
    const replaced = (changes, area) => {
        if (area === 'session' && changes.activeRead && changes.activeRead.newValue !== sid) finish();
    };
    const finish = () => {
        if (stopped) return;
        stopped = true;
        chrome.storage.onChanged.removeListener(replaced);
        chrome.runtime.sendMessage({ type: 'read-aloud:stop', sid }).catch(() => {});
        audio.pause();
        if (url) URL.revokeObjectURL(url);
        tell('close');
    };
    chrome.storage.onChanged.addListener(replaced);
    window.addEventListener('pagehide', finish, { once: true });
    const { activeRead } = await chrome.storage.session.get('activeRead');
    if (activeRead !== sid || stopped) { finish(); return; }
    bar.querySelector('[data-act="close"]').addEventListener('click', finish);
    bar.querySelector('[data-act="stop"]').addEventListener('click', finish);

    function render() {
        toggleBtn.textContent = paused ? '▶' : '⏸';
        toggleBtn.setAttribute('aria-label', paused ? 'Play' : 'Pause');
        const phase = paused ? 'Paused' : ready ? 'Reading' : 'Loading…';
        statusEl.textContent = chunks.length > 1 ? phase + ' · ' + (index + 1) + '/' + chunks.length : phase;
    }

    async function play() {
        if (paused || stopped || !ready) return;
        try {
            await audio.play();
        } catch (err) {
            if (paused || stopped || err.name === 'AbortError') return;
            paused = true;
            render();
            if (err.name === 'NotAllowedError') statusEl.textContent = 'Press Play to start';
            else showError(err);
        }
    }

    toggleBtn.addEventListener('click', () => {
        paused = !paused;
        render();
        if (paused) audio.pause();
        else play();
    });
    voiceSel.addEventListener('change', () => { state.voice = voiceSel.value; next = null; });
    speedIn.addEventListener('input', () => { state.speed = Number(speedIn.value); next = null; });
    audio.addEventListener('timeupdate', () => {
        if (audio.duration) progress.value = String((audio.currentTime / audio.duration) * 100);
    });
    progress.addEventListener('input', () => {
        if (ready && audio.duration) audio.currentTime = (Number(progress.value) / 100) * audio.duration;
    });

    // Keep only the current URL and one pending chunk, even on book-length pages.
    const fetchChunk = (i) => synthesize({ sentences: chunks[i], voice: state.voice, speed: state.speed });
    async function load() {
        if (stopped) return;
        if (index >= chunks.length) { finish(); return; }
        ready = false;
        progress.disabled = true;
        progress.value = '0';
        if (url) URL.revokeObjectURL(url);
        url = null;
        render();
        const pending = next || fetchChunk(index);
        next = null;
        let blob;
        try { blob = await pending; }
        catch (err) {
            if (!stopped) throw err;
            return;
        }
        if (stopped) return;
        url = URL.createObjectURL(blob);
        audio.src = url;
        ready = true;
        progress.disabled = false;
        render();
        if (index + 1 < chunks.length) {
            next = fetchChunk(index + 1);
            next.catch(() => {}); // surfaced when the next part is requested
        }
        await play();
    }
    audio.onended = () => { index++; load().catch(showError); };
    await load();
}

main().catch(showError);
