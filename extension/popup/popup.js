import { getSettings, setSettings, getToken } from '../shared/settings.js';
import { fillVoices, showSpeed } from '../shared/voices.js';
import { checkConnection, CONNECTION_TEXT } from '../shared/api.js';

const voiceSel = document.getElementById('voice');
const speed = document.getElementById('speed');
const dot = document.getElementById('dot');
const conn = document.getElementById('connection');

async function init() {
    const s = await getSettings();
    fillVoices(voiceSel, s.voice);
    speed.value = String(s.speed);
    showSpeed(speed, document.getElementById('speedVal'));

    // Green only if a read would succeed: a healthy server that refuses the
    // token is amber, since every read there would fail.
    const r = await checkConnection({ baseUrl: s.baseUrl, token: await getToken(s.baseUrl) });
    dot.classList.add(r.ok ? 'ok' : r.reason === 'unreachable' ? 'bad' : 'warn');
    conn.textContent = r.ok && r.email ? `Signed in as ${r.email}` : CONNECTION_TEXT[r.reason];
}

voiceSel.addEventListener('change', () => setSettings({ voice: voiceSel.value }));
speed.addEventListener('change', () => setSettings({ speed: parseFloat(speed.value) }));
document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());

for (const btn of document.querySelectorAll('button.read')) {
    btn.addEventListener('click', async () => {
        const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
        if (!tab || tab.id == null) return;
        const result = await chrome.runtime.sendMessage({ type: 'read-aloud:popup-read', tabId: tab.id, mode: btn.dataset.mode }).catch(() => null);
        if (!result?.ok) {
            dot.className = 'dot warn';
            conn.textContent = 'Can’t read this tab. Open a regular web page and try again.';
            return;
        }
        window.close();
    });
}

init();
