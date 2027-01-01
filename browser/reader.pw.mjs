import { test, expect } from '@playwright/test';
import { loadFixture, sseText } from '../src/lib/chatFixtures.testutil.js';
import AxeBuilder from '@axe-core/playwright';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

// Eight seconds of PCM so that Chromium exercises real media time without a model: silence, or a voice-like tone that
// starts anew three times a second.
function wav(tone = false) {
    const b = Buffer.alloc(44 + 8 * 8000, 128);
    if (tone) for (let i = 0; i < 8 * 8000; i++) b[44 + i] = 128 + (i % 2667 < 1400 ? 60 * Math.sin(i * .25) : 0);
    b.write('RIFF'); b.writeUInt32LE(b.length - 8, 4); b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(8000, 24); b.writeUInt32LE(8000, 28);
    b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
    b.write('data', 36); b.writeUInt32LE(b.length - 44, 40);
    return b.toString('base64');
}

const projects = ['Hill', 'Harbor'].map(name => {
    const id = name.toLowerCase();
    // Fill the first page so opening the right file alone cannot satisfy the citation test.
    const intro = id === 'harbor' ? 'The keeper checks the weather.\n\n'.repeat(40) : '';
    const body = intro + readFileSync('docs/demo/' + id + '/README.md', 'utf8');
    return { id, name, body, doc_id: createHash('sha256').update(body).digest('hex') };
});

async function start(page, signedIn = true, citedPage = 2, admin = false, pdf = null) {
    const source = pdf ? { docId: createHash('sha256').update(pdf).digest('hex'), docName: 'Harbor.pdf' }
        : { docId: projects[1].doc_id, docName: 'README.md' };
    const routes = {
        '/v1/auth/me': { id: 'test', role: admin ? 'admin' : 'member', email: 'reader@example.org', capabilities: admin ? ['reader', 'admin'] : ['reader', 'chat'] },
        '/v1/health': { status: 'ok', database: 'ok', model_loaded: true },
        '/v1/projects': projects.map(({ id, name }) => ({ id, name, member_count: 3, doc_count: 1, my_role: 'reader',
            personal_group: { id, name: name + ' collection', position: 1 } })),
        '/v1/synthesize': { audio_base64: wav() },
        '/v1/chat/voice': { audio_base64: wav() },
        '/v1/inference/models': { models: [{ id: 'ollama:test', name: 'test', provider: 'ollama', capabilities: {} }] },
    };
    for (const { id, doc_id } of projects) {
        routes['/v1/projects/' + id + '/documents'] = [{ name: 'README.md', doc_id, version: 1 }];
    }
    await page.route('**/v1/**', route => {
        const path = new URL(route.request().url()).pathname;
        if (path === '/v1/auth/me' && !signedIn) return route.fulfill({ status: 401, json: {} });
        if (path.endsWith('/turns')) {
            const events = loadFixture('context');
            events.find(e => e.type === 'text-delta').delta = `Twice every 30 seconds. “The harbor lighthouse flashes twice every 30 seconds.” (page ${citedPage}).`;
            Object.assign(events[1].items[0], source, { pages: [citedPage] });
            events.splice(-1, 0, { type: 'data-sources', ...source, pages: [citedPage], used: true });
            events.forEach((event, i) => { event.seq = i + 1; });
            return route.fulfill({ contentType: 'text/event-stream', body: sseText(events) });
        }
        if (pdf && path === '/v1/docs/' + source.docId + '/file') {
            return route.fulfill({ contentType: 'application/pdf', body: pdf });
        }
        if (path.endsWith('/position')) {
            return route.fulfill({ json: { owner: 'test', page: 1, sentence_index: -1, revision: 0 } });
        }
        const file = projects.find(doc => path === '/v1/docs/' + doc.doc_id + '/file');
        if (file) return route.fulfill({ contentType: 'text/markdown', body: file.body });
        return route.fulfill({ json: routes[path] ?? [] });
    });
    await page.goto('/');
    return () => { signedIn = true; };
}

// `part`: a selector, for one part of the page only.
async function audit(page, part = null) {
    await page.evaluate(() => Promise.all(document.getAnimations().filter(a =>
        a.effect.getTiming().iterations !== Infinity).map(a => a.finished.catch(() => {}))));
    const axe = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']);
    if (part) axe.include(part);
    const problems = await axe.analyze();
    expect.soft(problems.violations.map(v => [v.id, v.nodes.map(n => n.target)])).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

test('sign in again and reach the reader by keyboard', async ({ page }) => {
    const authenticate = await start(page, false);
    await expect(page.getByText('Sign in', { exact: true })).toBeVisible();
    authenticate();
    await page.reload();
    await expect(page.getByText('From Library', { exact: true })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByText('Skip to main content')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#reader-main')).toBeFocused();
});

async function trackPlayback(page) {
    await page.addInitScript(() => {
        const play = HTMLMediaElement.prototype.play;
        HTMLMediaElement.prototype.play = function (...args) {
            window.clip = this;
            return play.apply(this, args);
        };
    });
}

test('local file progress survives reopening only in the original browser profile', async ({ page, browser }) => {
    const requests = [];
    const open = async (target, word = 'North') => {
        target.on('request', request => {
            if (request.url().endsWith('/position')) requests.push(request.method());
        });
        await target.locator('input[type=file]').first().setInputFiles({
            name: 'README.md', mimeType: 'text/markdown', buffer: Buffer.from((word + ' is here.\n\n').repeat(90)),
        });
        return target.getByLabel('Page number', { exact: true });
    };
    await start(page);
    const number = await open(page);
    await expect(number).toHaveValue('1');
    await page.getByTitle('Next Page', { exact: true }).click();
    await expect(number).toHaveValue('2');
    await page.reload();
    await expect(await open(page, 'South')).toHaveValue('1');
    await page.getByTitle('Next Page', { exact: true }).click();
    await page.getByTitle('Next Page', { exact: true }).click();
    await expect(number).toHaveValue('3');
    await page.reload();
    await expect(await open(page)).toHaveValue('2');

    await page.reload();
    await expect(await open(page, 'South')).toHaveValue('3');

    const other = await browser.newPage();
    try {
        await start(other);
        await expect(await open(other)).toHaveValue('1');
        expect(requests).toEqual([]);
    } finally {
        await other.close();
    }
});

test('open a local file, pause mid-sentence and resume the same clip', async ({ page }) => {
    await trackPlayback(page);
    await start(page);
    const chooser = page.waitForEvent('filechooser');
    await page.getByText('Choose file', { exact: true }).click();
    await (await chooser).setFiles({ name: 'sample.txt', mimeType: 'text/plain',
        buffer: Buffer.from('Listen to this example before continuing. Here is a second sentence.') });
    const toggle = page.getByTitle('Play/Pause (Space)');
    await toggle.click();
    await page.waitForFunction(() => window.clip?.currentTime > 0.2);
    await toggle.click();
    await page.waitForFunction(() => window.clip.paused);
    const paused = await page.evaluate(() => {
        window.original = window.clip;
        window.firstUrl = window.clip.src;
        window.clip.addEventListener('play', () => { window.resumedAt = window.clip.currentTime; }, { once: true });
        return window.clip.currentTime;
    });
    await toggle.click();
    await page.waitForFunction(t => window.clip.currentTime > t + 0.2, paused);
    expect(await page.evaluate(() => window.resumedAt)).toBeGreaterThanOrEqual(paused - 0.01);
    expect(await page.evaluate(() => window.clip === window.original && window.clip.src === window.firstUrl)).toBe(true);
    await page.evaluate(() => { window.clip.currentTime = window.clip.duration - 0.1; });
    await page.waitForFunction(() => window.clip.src !== window.firstUrl && !window.clip.paused);
});

test('saved audio plays through a network outage and can be deleted', async ({ page, context }) => {
    await page.setViewportSize({ width: 384, height: 800 });
    await trackPlayback(page);
    await start(page);
    let calls = 0;
    page.on('request', request => {
        if (request.url().endsWith('/synthesize')) calls++;
    });
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('Listen to the first sentence. Here is another.'),
    });
    const preferences = page.getByTitle('Reading preferences');
    await preferences.click();
    const save = page.getByRole('button', { name: 'Save page 1 offline' });
    await save.click();
    await expect(page.getByText('Saved pages · 1')).toBeVisible();
    expect(calls).toBe(2);
    await page.getByRole('button', { name: 'Close preferences' }).click();
    await context.setOffline(true);
    const controls = page.getByRole('navigation', { name: 'Reading controls' });
    await controls.getByRole('button', { name: 'Read aloud' }).click();
    await page.waitForFunction(() => window.clip?.currentTime > 0.2);
    const first = await page.evaluate(() => {
        window.clip.currentTime = window.clip.duration - 0.1;
        return window.clip.src;
    });
    await page.waitForFunction(src => window.clip.src !== src && window.clip.currentTime > 0.2, first);
    expect(calls).toBe(2);
    await preferences.click();
    page.once('dialog', dialog => dialog.accept());
    await page.getByRole('button', { name: 'Delete saved audio' }).click();
    await expect(save).toBeVisible();
    expect(await page.evaluate(() => window.clip.paused && !window.clip.hasAttribute('src'))).toBe(true);
});

test('phone preferences scroll to the last control and back to Close', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 669 });
    await start(page);
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('One sentence.'),
    });
    await page.getByTitle('Reading preferences').click();
    const dialog = page.getByRole('dialog', { name: 'Reading preferences' });
    const close = dialog.getByRole('button', { name: 'Close preferences' });
    const follow = dialog.getByRole('checkbox', { name: 'Follow narration as it plays' });
    await expect(close).toBeInViewport({ ratio: 1 });
    await follow.scrollIntoViewIfNeeded();
    await expect(follow).toBeInViewport({ ratio: 1 });
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await close.scrollIntoViewIfNeeded();
    await expect(close).toBeInViewport({ ratio: 1 });
    await close.click();
    await expect(dialog).toBeHidden();
});

for (const [event, width, height] of [['visibilitychange', 384, 800], ['resume', 412, 960]]) {
    test(`mobile sleep timer catches up on ${event} at ${height}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await trackPlayback(page);
        await start(page);
        await page.locator('input[type=file]').first().setInputFiles({
            name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('Listen to the first sentence. Here is another.'),
        });
        const controls = page.getByRole('navigation', { name: 'Reading controls' });
        const read = controls.getByRole('button', { name: 'Read aloud' });
        const now = Date.now();
        await page.clock.setFixedTime(now);
        const preferences = page.getByTitle('Reading preferences');
        await preferences.click();
        const timer = page.getByRole('combobox', { name: 'Sleep timer' });
        await expect(timer).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('button', { name: 'Close preferences' })).toBeInViewport({ ratio: 1 });
        await timer.selectOption('15');
        await page.getByRole('button', { name: 'Close preferences' }).click();
        await read.click();
        await page.waitForFunction(() => window.clip?.currentTime > 0.2);
        await page.clock.setFixedTime(now + 16 * 60000);
        await page.evaluate(name => document.dispatchEvent(new Event(name)), event);
        await expect(read).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => window.clip.paused)).toBe(true);
        await preferences.click();
        await expect(timer).toHaveValue('0');
    });
}

test('mobile narration holds the playhead after an external pause', async ({ page }) => {
    await page.setViewportSize({ width: 384, height: 800 });
    await trackPlayback(page);
    await start(page);
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('Listen to the first sentence. Here is another.'),
    });
    const controls = page.getByRole('navigation', { name: 'Reading controls' });
    const read = controls.getByRole('button', { name: 'Read aloud' });
    await read.click();
    await page.waitForFunction(() => window.clip?.currentTime > 0.2);
    expect(await page.evaluate(() => navigator.mediaSession.metadata.title)).toBe('Natural Reader');
    const paused = await page.evaluate(() => {
        window.original = window.clip;
        window.clip.pause();
        return window.clip.currentTime;
    });
    await expect(read).toBeVisible();
    await expect.poll(() => page.evaluate(() => navigator.mediaSession.playbackState)).toBe('paused');
    await read.click();
    await page.waitForFunction(time => window.clip.currentTime > time + 0.2, paused);
    expect(await page.evaluate(() => window.clip === window.original &&
        navigator.mediaSession.playbackState === 'playing')).toBe(true);
});

for (const width of [360, 1280]) {
    test('project picker and accessibility at ' + width, async ({ page }) => {
        await page.setViewportSize({ width, height: 800 });
        await start(page);
        const library = page.getByText('From Library', { exact: true });
        await expect(library).toBeVisible();
        await audit(page);
        await library.click();
        await page.getByText('Hill collection', { exact: true }).click();
        await expect(page.getByText('Harbor', { exact: true })).toHaveCount(0);
        await page.getByText('Hill', { exact: true }).click();
        await page.getByText('README.md', { exact: true }).click();
        await expect(page.getByRole('region', { name: 'Document pages' }).getByText(/observatory beacon flashes/)).toBeVisible();
        await audit(page);
    });
}

async function openHarborReader(target) {
    await target.getByText('From Library', { exact: true }).click();
    await target.getByText('Harbor collection', { exact: true }).click();
    await target.getByText('Harbor', { exact: true }).click();
    await target.getByText('README.md', { exact: true }).click();
    return target.getByLabel('Page number', { exact: true });
}

test('Library position recovery retries a dropped save and reopens a newer position safely', async ({ page }) => {
    let saved = { owner: 'test', page: 1, sentence_index: -1, revision: 0 };
    let drop = true;
    const writes = [];
    await start(page);
    await page.route('**/v1/docs/' + projects[1].doc_id + '/position', route => {
        if (route.request().method() === 'PUT') {
            const body = route.request().postDataJSON();
            writes.push(body.revision);
            if (drop) return route.abort('internetdisconnected');
            if (body.revision !== saved.revision) return route.fulfill({ status: 409, json: {} });
            saved = { ...body, revision: saved.revision + 1 };
        }
        return route.fulfill({ json: saved });
    });
    const number = page.getByLabel('Page number', { exact: true });
    const retry = page.getByRole('button', { name: 'Retry save' });
    const flush = () => page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    await openHarborReader(page);
    await page.getByTitle('Next Page', { exact: true }).click();
    await expect(number).toHaveValue('2');
    await flush();
    await expect(retry).toBeVisible();
    const desktop = page.viewportSize();
    await page.setViewportSize({ width: 384, height: 669 });
    await expect(retry).toBeInViewport();
    drop = false;
    await retry.click();
    await page.setViewportSize(desktop);
    await expect.poll(() => saved.page).toBe(2);
    await expect(retry).toHaveCount(0);

    drop = true;
    await page.getByTitle('Previous Page', { exact: true }).click();
    await expect(number).toHaveValue('1');
    await flush();
    await expect(retry).toBeVisible();
    saved = { ...saved, sentence_index: 2, revision: 2 };
    drop = false;
    await retry.click();
    await expect(page.getByText(/Reading position changed elsewhere/)).toBeVisible();
    await expect(retry).toHaveCount(0);
    await flush();
    await page.reload();
    await openHarborReader(page);
    await expect(number).toHaveValue('2');
    expect(saved.sentence_index).toBe(2);
    expect(writes).toEqual([0, 0, 1, 1]);
});

test('Library position follows the reader across profiles and rejects a stale tab', async ({ page, browser }) => {
    let saved = { owner: 'test', page: 1, sentence_index: -1, revision: 0 };
    const open = async target => {
        await start(target);
        await target.route('**/v1/docs/' + projects[1].doc_id + '/position', route => {
            if (route.request().method() === 'PUT') {
                const body = route.request().postDataJSON();
                if (body.revision !== saved.revision) return route.fulfill({ status: 409, json: {} });
                saved = { ...body, revision: saved.revision + 1 };
            }
            return route.fulfill({ json: saved });
        });
        return openHarborReader(target);
    };
    const flush = target => target.evaluate(() => window.dispatchEvent(new Event('pagehide')));
    const first = await open(page);
    await expect(first).toHaveValue('1');
    await page.getByTitle('Next Page', { exact: true }).click();
    await expect(first).toHaveValue('2');
    await flush(page);
    await expect.poll(() => saved.page).toBe(2);
    const other = await browser.newPage();
    try {
        await trackPlayback(other);
        const second = await open(other);
        await expect(second).toHaveValue('2');
        await other.getByTitle('Previous Page', { exact: true }).click();
        await expect(second).toHaveValue('1');
        await flush(other);
        await expect.poll(() => saved.revision).toBe(2);
        await page.getByTitle('Previous Page', { exact: true }).click();
        await expect(first).toHaveValue('1');
        await flush(page);
        await expect(page.getByText(/Reading position changed elsewhere/).first()).toBeVisible();
        expect(saved.revision).toBe(2);
        await other.getByTitle('Play/Pause (Space)').click();
        await other.waitForFunction(() => window.clip?.currentTime > 0.2);
        await other.getByTitle('Play/Pause (Space)').click();
        await expect.poll(() => saved.revision, { timeout: 2000 }).toBe(3);
        expect(saved.sentence_index).toBe(0);
    } finally {
        await other.close();
    }
});

async function askAboutLighthouse(page, citedPage = 2, pdf = null) {
    await start(page, true, citedPage, false, pdf);
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await page.locator('select:visible').selectOption('ollama:test');
    await page.locator('textarea:visible').fill('Find the lighthouse');
    await page.getByTitle('Send (Enter)').click();
    return page.getByTitle(`Open page ${citedPage}`).last();
}

test('unavailable chat citation keeps the answer visible', async ({ page }) => {
    const citation = await askAboutLighthouse(page);
    await page.route('**/v1/docs/*/file', route => route.fulfill({ status: 404, json: {} }));
    await citation.click();
    await expect(page.getByText(/Could not open "README.md"/).first()).toBeVisible();
    await expect(citation).toBeVisible();
    await expect(page.getByText(/Twice every 30 seconds/).first()).toBeVisible();
});

test('out-of-range citation warns before the fallback page can be mistaken for evidence', async ({ page }) => {
    const citation = await askAboutLighthouse(page, 42);
    await citation.click();
    await expect(page.getByText('Cited page 42 is unavailable. Showing page 2 instead.').first()).toBeVisible();
    await expect(page.getByRole('region', { name: 'Document pages' }).getByText(/harbor lighthouse flashes/)).toBeVisible();
    expect(await page.evaluate(() => CSS.highlights.has('cited-quote'))).toBe(false);
});

test('chat citation opens the cited passage on page two', async ({ page }) => {
    const citation = await askAboutLighthouse(page);
    await citation.click();
    await expect(page.getByRole('region', { name: 'Document pages' }).getByText(/harbor lighthouse flashes/)).toBeVisible();
});

test('an exact quote highlights only on the cited page', async ({ page }) => {
    const citation = await askAboutLighthouse(page);
    await citation.click();
    await expect.poll(() => page.evaluate(() => [...(CSS.highlights.get('cited-quote') || [])].map(String)))
        .toEqual(['The harbor lighthouse flashes twice every 30 seconds.']);
});

for (const kind of ['Markdown', 'PDF', 'PDF with duplicate text', 'PDF without the quote']) {
    test('cited page chip opens the correct passage in ' + kind, async ({ page }) => {
        const quote = 'The harbor lighthouse flashes twice every 30 seconds.';
        let pdf = null;
        if (kind.startsWith('PDF')) {
            const second = kind === 'PDF' ? quote : kind.includes('duplicate') ? quote + '<br>' + quote : 'Other text.';
            await page.setContent(`<p>First page</p><p style="break-before: page">${second}</p>`);
            pdf = await page.pdf();
        }
        await askAboutLighthouse(page, 2, pdf);
        const chip = page.getByRole('group', { name: 'Cited' }).getByRole('button', { name: /Source: page 2/ });
        await chip.click();
        if (pdf) await expect(page.locator('.textLayer[data-page="2"] span').first()).toBeAttached();
        const highlights = () => page.evaluate(() => [...(CSS.highlights.get('cited-quote') || [])].map(String));
        await expect.poll(highlights).toEqual(kind === 'Markdown' || kind === 'PDF' ? [quote] : []);
    });
}

test('extension toolbar pauses, resumes and stops playback', async ({ page }) => {
    await page.addInitScript(audio => {
        window.chrome ??= {}; // Some headless shells omit the extension namespace.
        window.chrome.runtime = {
            async sendMessage({ type }) {
                if (type === 'read-aloud:session') return { chunks: [['sample']] };
                if (type === 'read-aloud:stop') window.stopped = true;
                return { ok: true, audio };
            },
        };
        window.chrome.storage = {
            sync: { get: async () => ({}) },
            session: { get: async () => ({ activeRead: 'fixture' }) },
            onChanged: { addListener() {}, removeListener() {} },
        };
        window.Audio = class extends Audio {
            constructor() { super(); window.player = this; }
        };
    }, wav());
    await page.goto('/extension/toolbar/toolbar.html#fixture');
    await page.waitForFunction(() => window.player?.currentTime > 0);
    await page.getByRole('button', { name: 'Pause' }).click();
    expect(await page.evaluate(() => window.player.paused)).toBe(true);
    await page.getByRole('button', { name: 'Play' }).click();
    await page.waitForFunction(() => !window.player.paused);
    await page.getByRole('button', { name: 'Stop' }).click();
    await page.waitForFunction(() => window.stopped && window.player.paused);
});

test('Talk interrupts an audible reply on a second utterance', async ({ page }) => {
    await page.route('**/talk-fixture', route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto('/talk-fixture');
    await page.evaluate(async audio => {
        const { createConversation } = await import('/src/lib/speech/conversation.js');
        const player = new Audio();
        const turns = [];
        window.talk = { player, turns };
        const conversation = createConversation({
            audio: player,
            settings: { max_no_speech: 0.4, min_logprob: -1 },
            transcribe: async () => ({ text: turns.length ? 'Wait a moment' : 'Hello there',
                no_speech: 0.05, avg_logprob: -0.3 }),
            synthesize: async () => 'data:audio/wav;base64,' + audio,
            revoke() {},
            send: (text, options) => new Promise(resolve => {
                turns.push({ text, options, resolve });
                options.onStart('reply');
                if (turns.length === 1) options.onText('First sentence. Another sentence. ');
            }),
            abort: () => { window.talk.aborted = true; turns[0].resolve({ sent: true }); },
        });
        window.talk.speak = () => {
            conversation.speechStarted();
            conversation.speechEnded(new Float32Array(160));
        };
        window.talk.speak();
    }, wav());
    await page.waitForFunction(() => window.talk.player.currentTime > 0);
    await page.evaluate(() => window.talk.speak());
    await page.waitForFunction(() => window.talk.turns.length === 2);
    expect(await page.evaluate(() => {
        const { player, aborted, turns } = window.talk;
        return [aborted, player.paused, turns[1].text, turns[1].options.heard.messageId];
    })).toEqual([true, true, 'Wait a moment', 'reply']);
});

test('project briefing keeps group scope, pauses, resumes and opens its evidence', async ({ page }) => {
    await trackPlayback(page);
    await start(page);
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await page.locator('select:visible').selectOption('ollama:test');
    await page.getByRole('button', { name: /^Chat settings/ }).click();
    await page.getByRole('button', { name: 'No document', exact: true }).click();
    await page.getByText('Choose projects or groups…').click();
    await page.getByRole('button', { name: 'Hill collection (1)' }).click();
    await page.getByRole('checkbox', { name: 'Harbor', exact: true }).check();
    await audit(page);
    await page.getByRole('button', { name: 'Use 2 projects' }).click();
    await expect(page.getByRole('button', { name: 'Projects: Hill, Harbor' })).toBeFocused();
    const draft = page.getByRole('button', { name: 'Draft a project briefing' });
    const editor = page.getByRole('textbox', { name: 'Message' });
    await editor.fill('Existing question');
    await expect(draft).toHaveCount(0);
    await editor.clear();
    await draft.click();
    await expect(editor).toBeFocused();
    await expect(editor).toHaveValue(/Cite each finding/);
    await expect(draft).toHaveCount(0);
    await editor.fill((await editor.inputValue()) + ' Focus on the lighthouse.');
    const sent = page.waitForRequest(request => request.url().endsWith('/turns'));
    await page.getByTitle('Send (Enter)').click();
    const { context, message } = (await sent).postDataJSON();
    expect(message.content).toContain('Focus on the lighthouse.');
    expect(context.project_ids).toEqual(['hill', 'harbor']);
    expect(context.library).toBeFalsy();
    expect(context.doc_id).toBeNull();
    await page.getByTitle('Read aloud', { exact: true }).click();
    await page.waitForFunction(() => window.clip?.currentTime > 0.2);
    await page.getByTitle('Pause reading').click();
    await page.waitForFunction(() => window.clip.paused);
    const paused = await page.evaluate(() => window.clip.currentTime);
    await page.getByTitle('Resume reading').click();
    await page.waitForFunction(time => !window.clip.paused && window.clip.currentTime > time, paused);
    await page.getByTitle('Stop reading').click();
    await page.getByRole('group', { name: 'Cited' }).getByRole('button').click();
    await expect.poll(() => page.evaluate(() => CSS.highlights.has('cited-quote'))).toBe(true);
});

test('many groups stay inside the picker and cancel leaves filings alone', async ({ page }) => {
    await start(page);
    const groups = Array.from({ length: 100 }, (_, i) => ({ id: String(i), name: 'Collection ' + i }));
    await page.route('**/v1/projects/groups', route => route.fulfill({ json: groups }));
    const writes = [];
    page.on('request', request => {
        if (request.method() === 'PUT') writes.push(request.url());
    });
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await page.getByRole('tab', { name: 'Projects' }).click();
    const open = page.getByRole('button', { name: 'Groups for Hill' });
    await expect(open).toBeVisible();
    await page.setViewportSize({ width: 360, height: 640 });
    await open.click();
    const picker = page.getByRole('dialog', { name: 'Groups for Hill' });
    await expect(picker).toBeInViewport({ ratio: 1 });
    await picker.getByRole('searchbox').fill('99');
    await picker.getByRole('button', { name: 'Collection 99' }).click();
    await expect(picker.getByText('Add to Collection 99')).toBeVisible();
    await picker.getByText('Cancel').click();
    await expect(picker).toBeHidden();
    expect(writes).toEqual([]);
});

test('admin reviews access, cancels promotion and checks activity on mobile', async ({ page }) => {
    await start(page, true, 2, true);
    const changes = [];
    const events = [{ id: 1, at: '2026-01-01T00:00:00Z', actor: 'admin@example.com', subject: 'user@example.com',
        action: 'Account updated', changes: { status: ['pending', 'active'] } }];
    const responses = {
        '/v1/admin/overview': { checks: [], totals: { active: 2, pending: 1, projects: 1, documents: 2, bytes: 2000000, failed: 0, tokens: 347 } },
        '/v1/admin/users': [{ id: 'person', email: 'user@example.com', capabilities: ['reader'], status: 'active', role: 'member' }],
        '/v1/admin/users/person/details': { memberships: [{ name: 'Harbor', role: 'owner', sole_owner: true }], activity: events, entries: 2, exclusive: 1 },
        '/v1/admin/activity': events,
    };
    await page.route('**/v1/admin/**', route => {
        if (route.request().method() !== 'GET') changes.push(route.request().method());
        return route.fulfill({ json: responses[new URL(route.request().url()).pathname] ?? {} });
    });
    await page.getByRole('button', { name: 'Admin', exact: true }).click();
    await page.getByRole('button', { name: /Active people/ }).click();
    await page.getByText('Manage', { exact: true }).click();
    await expect(page.getByText('· Sole owner', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'admin', exact: true }).last().click();
    const prompt = page.waitForEvent('dialog').then(async dialog => {
        expect(dialog.message()).toContain('user@example.com');
        await dialog.dismiss();
    });
    await page.getByText('Confirm permissions').click();
    await prompt;
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    expect(changes).toEqual([]);
    await page.setViewportSize({ width: 360, height: 720 });
    await expect(page.getByText('Project memberships')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.getByLabel('Admin section', { exact: true }).selectOption('activity');
    await expect(page.getByText('status · pending → active')).toBeVisible();
});

for (const [width, height] of [[1280, 800], [390, 844]]) {
    test(`Add profile, Edit and an Overview link open where they can be seen, at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await start(page, true, 2, true);
        const profiles = ['Tutor', 'Critic', 'Storyteller', 'Reviewer', 'Coach', 'Cook'].map((name, i) => ({ id: `p${i}`, name,
            description: 'Explains step by step', backstory: '', text: '- Be brief.', enabled: true, isDefault: !i, chats: 0, warnings: [] }));
        const responses = {
            '/v1/admin/overview': { totals: null, checks: [{ id: 'voice_input', state: 'off', title: 'Voice input', summary: 'Off.', section: 'chat' }] },
            '/v1/admin/assistant/profiles': { houseRules: { text: 'Be kind.', maxChars: 2000, warnings: [] }, profiles, file: {},
                maxChars: 8000, backstoryMaxChars: 6000, nameMaxChars: 60, descriptionMaxChars: 200 },
            '/v1/admin/chat-options': { web_search: 'ask', source: 'default', searxng: true, voice_input: false, voice_source: 'default' },
        };
        await page.route('**/v1/admin/**', async route => {
            const path = new URL(route.request().url()).pathname;
            // The profiles come last, above the setting the link goes to, and must not push it away.
            if (path === '/v1/admin/assistant/profiles') await new Promise(done => setTimeout(done, 600));
            return route.fulfill({ json: responses[path] ?? {} });
        });
        if (width > 600) await page.getByRole('button', { name: 'Admin', exact: true }).click();
        else {
            await page.getByRole('button', { name: /^View:/ }).click();
            await page.getByRole('menu').getByText('Admin', { exact: true }).click();
        }
        await page.getByRole('button', { name: 'Open Chat' }).click();
        await expect(page.getByRole('button', { name: 'Add profile' })).toBeAttached();
        await expect(page.getByRole('group', { name: 'Voice input' })).toBeInViewport({ ratio: 1 });

        await page.getByRole('button', { name: 'Add profile' }).click();
        const name = page.getByLabel('Profile name');
        await expect(name).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole('heading', { name: 'New profile' })).toBeInViewport({ ratio: 1 });
        await name.fill('Gardener');
        await page.getByRole('button', { name: 'Add profile' }).click();     // pressed again: nothing is asked or lost
        await expect(name).toHaveValue('Gardener');
        await expect(name).toBeInViewport({ ratio: 1 });
        page.once('dialog', dialog => dialog.accept());
        await page.getByRole('button', { name: 'Cancel', exact: true }).click();
        await expect(page.getByRole('button', { name: 'Add profile' })).toBeFocused();
        // It may stop right at the edge, and a browser scrolls by whole pixels: up to half a pixel can stay hidden.
        await expect(page.getByRole('button', { name: 'Add profile' })).toBeInViewport({ ratio: .95 });

        await page.getByRole('button', { name: 'Edit Cook' }).click();
        await expect(page.getByRole('heading', { name: 'Edit Cook' })).toBeFocused();
        await expect(page.getByRole('heading', { name: 'Edit Cook' })).toBeInViewport({ ratio: 1 });
        await expect(name).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    });
}

// Scrolls as a person does, by the wheel or the glass: to `top`, or to the end.
const byHand = (list, top = null) => list.evaluate((el, to) => {
    el.dispatchEvent(new WheelEvent('wheel'));
    el.scrollTop = to ?? el.scrollHeight;
}, top);

for (const [width, height] of [[1280, 800], [390, 844]]) {
    test(`a long reply is paused from where it is being read, and in the Library, at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await trackPlayback(page);
        await start(page);
        await page.route('**/turns', route => {
            const events = loadFixture('context');
            events.find(e => e.type === 'text-delta').delta = 'The keeper checks the weather every hour.\n\n'.repeat(60);
            return route.fulfill({ contentType: 'text/event-stream', body: sseText(events) });
        });
        const go = async name => {
            if (width > 600) return page.getByRole('button', { name, exact: true }).click();
            await page.getByRole('button', { name: /^View:/ }).click();
            await page.getByRole('menu').getByText(name, { exact: true }).click();
        };
        await page.evaluate(() => localStorage.setItem('neural-pdf-selectedModel', '"ollama:test"'));
        await page.reload();
        await go('Chat');
        await page.getByRole('textbox', { name: 'Message' }).fill('What does the keeper do?');
        await page.getByTitle('Send (Enter)').click();
        await page.getByTitle('Read aloud', { exact: true }).click();
        await page.waitForFunction(() => window.clip?.currentTime > 0.1);

        const list = page.getByRole('region', { name: 'Conversation' });
        const first = list.getByText('The keeper checks the weather every hour.').first();
        await expect(first).toBeInViewport({ ratio: 1 });                          // the page went to where the voice begins
        await byHand(list, 900);
        await expect(page.getByTitle('Pause reading')).not.toBeInViewport();      // the reply's own button is far below
        const pause = page.getByRole('button', { name: 'Pause the read-aloud' });
        await expect(pause).toBeInViewport({ ratio: 1 });
        const back = page.getByRole('button', { name: 'Back to the voice' });
        await expect(back).toBeVisible();
        await audit(page);
        await pause.click();                                                       // Back to the voice doesn't cover it
        await page.waitForFunction(() => window.clip.paused);
        expect(await list.evaluate(el => el.scrollTop)).toBe(900);
        await back.click();
        await expect(first).toBeInViewport({ ratio: 1 });
        await expect(back).toHaveCount(0);

        await go('Library');
        await page.getByRole('button', { name: 'Resume the read-aloud' }).click();
        await page.waitForFunction(() => !window.clip.paused);
        await page.getByRole('button', { name: 'Stop the read-aloud' }).click();
        await page.waitForFunction(() => window.clip.paused);
        await expect(page.getByRole('group', { name: 'Reply being read aloud' })).toHaveCount(0);
    });
}

// Someone who may talk, with a made-up microphone. window.mics: every microphone opened, for whether it is still on.
// say() asks a recorded question into it.
async function mayTalk(page) {
    await page.route('**/v1/speech/transcriptions', route => route.fulfill({ json: { text: 'What does the keeper do?', no_speech: .02, avg_logprob: -.2, language: 'en' } }));
    await page.route('**/v1/auth/me', route => route.fulfill({ json: { id: 'test', role: 'member', email: 'reader@example.org', capabilities: ['reader', 'chat', 'tts', 'talk'] } }));
    await page.route('**/v1/speech/status', route => route.fulfill({ json: {
        enabled: true, ready: true, state: 'ready', engine: 'local', heard_by: 'this server', default_model: { id: 'small', label: 'Whisper small' },
        languages: [{ code: 'si', name: 'Sinhala' }, { code: 'en', name: 'English' }], hears: [{ code: 'en', model: 'small', label: 'Whisper small' }],
        window: { vad_start: 0.5, vad_stay: 0.35, min_speech_ms: 250, pre_roll_ms: 300, silence_ms: 700, first_clause_chars: 30, gate: true, gate_db: 9, max_no_speech: 0.6, min_logprob: -1, language: 'si' },
    } }));
    await page.addInitScript(question => {
        localStorage.setItem('neural-pdf-selectedModel', '"ollama:test"');
        // A microphone in a quiet room; hum() makes four syllables a second in it.
        navigator.mediaDevices.getUserMedia = async () => {
            const context = new AudioContext(), out = context.createMediaStreamDestination(), loud = context.createGain(), tone = context.createOscillator();
            loud.gain.value = 0; tone.frequency.value = 220; tone.connect(loud).connect(out); tone.start();
            window.mics = [...(window.mics ?? []), out.stream.getAudioTracks()[0]];
            window.hum = () => setInterval(() => { loud.gain.value = loud.gain.value ? 0 : .4; }, 125);
            window.say = async () => {
                const voice = context.createBufferSource();
                voice.buffer = await context.decodeAudioData(Uint8Array.from(atob(question), c => c.charCodeAt(0)).buffer);
                voice.connect(out);
                voice.start();
            };
            return out.stream;
        };
    }, readFileSync('server/tests/fixtures/phone/question1.wav').toString('base64'));
}

// Every button and choice in `scope` is whole on the screen and big enough for a finger.
async function inReach(page, scope) {
    const { width, height } = page.viewportSize();
    for (const control of await scope.locator('button:visible, label:visible, summary:visible').all()) {
        const box = await control.boundingBox(), name = await control.evaluate(el => el.getAttribute('aria-label') || el.textContent);
        expect.soft(box.x, name).toBeGreaterThanOrEqual(0);
        expect.soft(box.x + box.width, name).toBeLessThanOrEqual(width);
        expect.soft(box.y, name).toBeGreaterThanOrEqual(0);
        expect.soft(box.y + box.height, name).toBeLessThanOrEqual(height);
        expect.soft(Math.min(box.width, box.height), name).toBeGreaterThanOrEqual(43);
    }
}

for (const [width, height] of [[1280, 800], [390, 844]]) {
    test(`the chat follows the voice in Talk, through another view and a second question, at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await trackPlayback(page);
        await start(page);
        await mayTalk(page);
        const svg = '<svg viewBox="0 0 300 400"><title>A lamp</title><rect width="300" height="400" fill="green"/></svg>';
        const replies = [1, 2].map(turn => Array.from({ length: 40 }, (_, i) => `Line ${i + 1} of reply ${turn} is about the lamp.\n\n`).join(''));
        replies.push(`${replies[1]}Here it is:\n\n\`\`\`svg\n${svg}\n\`\`\``);
        let turn = 0;
        await page.route('**/turns', route => {
            turn += 1;
            const events = loadFixture('context');
            events.find(e => e.type === 'text-delta').delta = replies[turn - 1];
            return route.fulfill({ contentType: 'text/event-stream', body: sseText(events).replaceAll('message-id>', `message-id-${turn}>`) });
        });
        await page.reload();
        const go = async name => {
            if (width > 600) return page.getByRole('button', { name, exact: true }).click();
            await page.getByRole('button', { name: /^View:/ }).click();
            await page.getByRole('menu').getByText(name, { exact: true }).click();
        };
        // Seconds of sound for each line: on to the next one.
        const skip = async times => {
            for (let i = 0; i < times; i++) {
                const was = await page.evaluate(() => window.clip.src);
                await page.evaluate(() => { window.clip.currentTime = window.clip.duration - .05; });
                await page.waitForFunction(src => window.clip.src !== src && window.clip.currentTime > 0, was);
            }
        };
        const list = page.getByRole('region', { name: 'Conversation' });
        const line = (n, reply) => list.getByText(`Line ${n} of reply ${reply} is about the lamp.`, { exact: true });

        await go('Chat');
        await page.getByRole('button', { name: 'Talk', exact: true }).click();
        await expect(page.getByRole('status').filter({ hasText: 'Listening' }).first()).toBeVisible({ timeout: 20_000 });
        await page.evaluate(() => window.say());
        await page.waitForFunction(() => window.clip?.currentTime > 0, null, { timeout: 15_000 });
        await expect(line(1, 1)).toBeInViewport({ ratio: 1 });
        await skip(24);
        await expect(line(25, 1)).toBeInViewport({ ratio: 1 });
        await expect(line(1, 1)).not.toBeInViewport();

        // Talk goes on in another view, and the chat finds its line again.
        await go('Library');
        await skip(10);
        await go('Chat');
        await expect(line(35, 1)).toBeInViewport({ ratio: 1 });

        // The next question comes into view at once: the page never goes back up the reply before.
        await line(5, 1).evaluate(el => {
            const list = el.closest('[role=region]');
            window.wentBack = false;
            list.addEventListener('scroll', () => { window.wentBack ||= el.getBoundingClientRect().bottom > list.getBoundingClientRect().top; });
        });
        const before = await page.evaluate(() => { window.say(); return window.clip.src; });
        await expect(line(1, 2)).toBeInViewport({ ratio: 1, timeout: 15_000 });
        expect(await page.evaluate(() => window.wentBack)).toBe(false);
        await page.waitForFunction(src => window.clip.src !== src && window.clip.currentTime > 0, before);
        await skip(24);
        await expect(line(25, 2)).toBeInViewport({ ratio: 1 });
        await page.getByRole('button', { name: 'End', exact: true }).or(page.getByRole('button', { name: /Talk controls$/ })).first().click();
        const end = page.getByRole('button', { name: 'End', exact: true });
        if (await end.count()) await end.click();

        // Typed, and without a voice: the end of the reply shows, also when that is a drawing, which comes later.
        await page.getByRole('textbox', { name: 'Message' }).fill('Draw the lamp.');
        await page.getByTitle('Send (Enter)').click();
        await expect(list.getByRole('img', { name: 'Drawing: A lamp' })).toBeInViewport({ ratio: .9 });
    });
}

for (const [place, width, height] of [['Behind the text', 360, 640], ['In a slim row', 360, 640], ['In a slim row', 390, 844], ['Behind the text', 844, 390]]) {
    test(`Talk leaves a phone's screen to the text, ${place.toLowerCase()} at ${width}x${height}`, async ({ page }) => {
        const behind = place === 'Behind the text';
        await page.setViewportSize({ width, height });
        await start(page);
        await mayTalk(page);
        await page.route('**/turns', route => {
            const events = loadFixture('context');
            events.find(e => e.type === 'text-delta').delta = 'The keeper checks the weather every hour.\n\n'.repeat(60);
            return route.fulfill({ contentType: 'text/event-stream', body: sseText(events) });
        });
        await page.reload();
        const go = async name => {
            await page.getByRole('button', { name: /^View:/ }).click();
            await page.getByRole('menu').getByText(name, { exact: true }).click();
        };
        await go('Chat');
        await page.getByRole('button', { name: 'Talk', exact: true }).click();
        const talk = page.getByRole('group', { name: 'Talk', exact: true }), says = talk.getByRole('status');
        const places = talk.getByRole('radiogroup', { name: 'Where the voices show' });
        await expect(says).toHaveText('Listening', { timeout: 20_000 });                 // the speech detector loads first

        // Everything stands open until the first words.
        await places.getByText(place).click();
        await expect(talk.getByRole('button', { name: /^Speaking:/ })).toBeVisible();
        await expect(talk.getByRole('button', { name: 'Talk settings' })).toBeVisible();
        await inReach(page, talk.locator('.talk-tray'));
        for (const opener of await talk.locator('[aria-haspopup]').all()) {              // who answers, what about, which language
            await opener.click();
            await expect(talk.getByRole('menu')).toBeInViewport({ ratio: 1 });
            await inReach(page, talk.getByRole('menu'));
            await page.keyboard.press('Escape');
            await expect(talk.getByRole('menu')).toHaveCount(0);
        }
        await audit(page, 'main');

        // The first words fold it away, and the reply has the screen.
        await page.evaluate(() => window.say());
        await expect(places).toHaveCount(0);
        await expect(says).toHaveText('Speaking', { timeout: 15_000 });
        await inReach(page, talk);
        await audit(page, behind ? 'main' : '.talk-phone');
        const list = page.getByRole('region', { name: 'Conversation' });
        const covered = await talk.evaluate(el => el.getBoundingClientRect().height);
        expect(covered).toBeLessThan(behind ? 60 : 72);
        const lines = list.getByText('The keeper checks the weather every hour.'), first = lines.first(), last = lines.last();
        await expect(first).toBeInViewport({ ratio: 1 });                                // the page stays where the voice is
        await byHand(list);
        await expect(last).toBeInViewport({ ratio: 1 });                                 // the end of the text is clear of the controls
        const end = await last.boundingBox();
        expect(end.y + end.height).toBeLessThanOrEqual((await talk.boundingBox()).y);

        // Reading elsewhere: the drawing behind the text goes, and the button that comes up lies beside the controls.
        const back = page.getByRole('button', { name: 'Back to the voice' });
        const [a, b] = [await back.boundingBox(), await talk.boundingBox()];
        expect(a.x + a.width <= b.x || a.y + a.height <= b.y).toBe(true);
        if (behind) await expect(page.locator('.talk-glow')).toHaveCSS('opacity', '0');
        await back.click();
        await expect(first).toBeInViewport({ ratio: 1 });
        if (behind) await expect(page.locator('.talk-glow')).toHaveCSS('opacity', '0.3');

        // One tap each: interrupt it, mute, and end.
        await talk.getByRole('button', { name: 'Interrupt' }).first().click();
        await expect(says).toHaveText('Listening');
        const pictures = () => (behind ? page.locator('.talk-glow canvas') : talk.locator('.talk-row canvas')).evaluate(async canvas => {
            const seen = new Set();
            for (let i = 0; i < 10; i++) { seen.add(canvas.toDataURL()); await new Promise(done => setTimeout(done, 50)); }
            return seen.size;
        });
        await page.evaluate(() => window.hum());
        await expect.poll(pictures).toBeGreaterThan(5);
        await talk.getByRole('button', { name: 'Mute' }).click();
        await expect(says).toHaveText('Muted');
        await expect.poll(pictures).toBe(1);

        // A reply read aloud meanwhile: its button, "Back to the voice" and Talk's controls keep clear of one another.
        await page.getByTitle('Read aloud', { exact: true }).click();
        await expect(first).toBeInViewport({ ratio: 1 });
        await byHand(list, 900);
        await expect(back).toBeVisible();
        const boxes = await Promise.all([back, page.getByRole('group', { name: 'Reply being read aloud' }), talk].map(l => l.boundingBox()));
        for (const [i, p] of boxes.entries()) for (const q of boxes.slice(i + 1)) {
            expect(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y).toBe(true);
        }
        await page.getByRole('button', { name: 'Stop the read-aloud' }).click();

        // Off to the Library and back: still folded, still the same place.
        await go('Library');
        await expect(says).toHaveText('Muted');
        await go('Chat');
        await expect(places).toHaveCount(0);
        await talk.getByRole('button', { name: /Talk controls$/ }).click();
        await expect(places.getByRole('radio', { name: place })).toBeChecked();
        await page.keyboard.press('Escape');
        await expect(places).toHaveCount(0);
        await expect(talk.getByRole('button', { name: /Talk controls$/ })).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('textbox', { name: 'Message' })).toBeFocused();

        await page.reload();
        await go('Chat');
        await page.getByRole('button', { name: 'Talk', exact: true }).click();
        await expect(places.getByRole('radio', { name: place })).toBeChecked();
    });
}

for (const [width, height] of [[1280, 800], [360, 640]]) {
    test(`Talk goes on in the Library and the Reader, and closes its microphone with the session, at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await trackPlayback(page);
        await start(page);
        await mayTalk(page);
        await page.reload();
        const wide = width > 600;
        const go = async name => {
            if (wide) return page.getByRole('button', { name, exact: true }).click();
            await page.getByRole('button', { name: /^View:/ }).click();
            await page.getByRole('menu').getByText(name, { exact: true }).click();
        };
        const mics = () => page.evaluate(() => window.mics.map(track => track.readyState));
        const talk = page.getByRole('group', { name: 'Talk', exact: true }), says = talk.getByRole('status');
        await page.locator('input[type=file]').first().setInputFiles({
            name: 'log.md', mimeType: 'text/markdown', buffer: Buffer.from('The keeper writes the log.\n\n'.repeat(30)),
        });
        await expect(page.getByLabel('Page number', { exact: true })).toBeVisible();
        await go('Chat');
        await page.getByRole('button', { name: 'Talk', exact: true }).click();
        await expect(says).toHaveText('Listening', { timeout: 20_000 });

        await go('Library');
        await expect(says).toHaveText('Listening');
        expect(await mics()).toEqual(['live']);                                    // the same one, never reopened
        await audit(page);
        for (const name of ['Mute', 'End']) {
            const button = talk.getByRole('button', { name });
            await expect(button).toBeInViewport({ ratio: 1 });
            expect((await button.boundingBox()).height).toBeGreaterThanOrEqual(43);
        }

        await go('Reader');
        await audit(page);
        if (wide) {                                                                // the chat beside the page has it, once
            await page.getByRole('button', { name: 'Chat beside the page' }).click();
            await expect(talk).toHaveCount(1);
            await expect(talk.getByRole('button', { name: 'Talk settings' })).toBeVisible();
            await page.getByRole('button', { name: 'Close the chat beside the page' }).click();
            await expect(talk.getByRole('button', { name: 'Talk settings' })).toHaveCount(0);
            expect(await mics()).toEqual(['live']);
        }
        await page.getByRole('button', { name: wide ? 'Read' : 'Read aloud', exact: true }).click();
        await expect(says).toHaveText('Muted');
        await expect(page.getByText(/^Talk is muted while something else is read aloud/)).toBeVisible();
        await page.waitForFunction(() => window.clip?.currentTime > 0.1);
        expect(await mics()).toEqual(['ended']);
        await audit(page, '.floating-talk');
        await talk.getByRole('button', { name: 'Unmute' }).click();
        await expect(says).toHaveText('Listening');
        await page.waitForFunction(() => window.clip.paused);

        // The session has ended on the server: the sign-in page must not leave a microphone open behind it.
        await page.route('**/v1/projects', route => route.fulfill({ status: 401, json: {} }));
        await go('Library');
        await expect(page.getByText('Sign in', { exact: true })).toBeVisible();
        await expect.poll(mics).toEqual(['ended', 'ended']);
    });
}

// The browser can take a while over a microphone: it asks the person first. `held`: which openings wait for
// window.arrive() or window.refuse(). Whatever the person does meanwhile is what counts.
async function holdMicrophone(page, ...held) {
    await page.addInitScript(held => {
        const open = navigator.mediaDevices.getUserMedia;
        let calls = 0;
        navigator.mediaDevices.getUserMedia = async () => {
            calls += 1;
            if (held.includes(calls)) await new Promise((arrive, refuse) => {
                Object.assign(window, { asked: calls, arrive, refuse: () => refuse(new DOMException('no', 'NotAllowedError')) });
            });
            return open();
        };
    }, held);
}
const mics = page => page.evaluate(() => (window.mics ?? []).map(track => track.readyState));
const talkOn = page => page.getByRole('group', { name: 'Talk', exact: true });
const press = (page, name) => page.getByRole('button', { name, exact: true }).first().click();

// Two chats from before: one about Hill, one about nothing.
async function olderChats(page) {
    const chat = (id, title, scopeProject = null) => ({ id, title, scopeProject, message_count: 2, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', pins: [], events: [],
        messages: [{ id: 'u1', role: 'user', content: 'Asked in ' + title, timestamp: 1 }, { id: 'a1', role: 'assistant', content: 'An answer long enough to be read aloud.', timestamp: 2, status: 'complete' }] });
    const all = [chat('s-hill', 'Hill chat', { id: 'hill', name: 'Hill' }), chat('s-plain', 'Plain chat')];
    await page.route('**/v1/chat/sessions', route => (route.request().method() === 'GET' ? route.fulfill({ json: all }) : route.fallback()));
    for (const one of all) await page.route('**/v1/chat/sessions/' + one.id, route => route.fulfill({ json: one }));
}
const openChat = async (page, title) => {
    await page.getByText(title, { exact: true }).first().click();
    await expect(page.getByText('Asked in ' + title)).toBeVisible();
};

/** Someone who may talk, with a page of text open in the Reader and Talk just pressed in a new chat. */
async function readyToTalk(page, ...held) {
    await trackPlayback(page);
    await start(page);
    await olderChats(page);
    await mayTalk(page);
    await holdMicrophone(page, ...held);
    await page.reload();
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'log.md', mimeType: 'text/markdown', buffer: Buffer.from('The keeper writes the log.\n\n'.repeat(30)),
    });
    await expect(page.getByLabel('Page number', { exact: true })).toBeVisible();
    await press(page, 'Chat');
    await press(page, 'Talk');
    return talkOn(page).getByRole('status');
}

for (const [what, act, says] of [
    ['End', page => press(page, 'End'), []],
    ['reading the page', page => press(page, 'Read'), ['Muted']],
    ['a second press', page => press(page, 'Mute'), ['Muted']],
]) {
    test(`a microphone that arrives after ${what} is closed at once`, async ({ page }) => {
        const status = await readyToTalk(page, 2);
        await expect(status).toHaveText('Listening', { timeout: 20_000 });
        await press(page, 'Reader');
        await press(page, 'Mute');
        await press(page, 'Unmute');
        await page.waitForFunction(() => window.asked === 2);
        await expect(status).toHaveText('Starting');                               // not "Listening" before it is there
        await act(page);
        await page.evaluate(() => window.arrive());
        await expect.poll(() => mics(page)).toEqual(['ended', 'ended']);
        await expect(status).toHaveText(says);
    });
}

test('Unmute the browser refuses says so, and the next one works', async ({ page }) => {
    const status = await readyToTalk(page, 2);
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    await press(page, 'Mute');
    await press(page, 'Unmute');
    await page.waitForFunction(() => window.asked === 2);
    await page.evaluate(() => window.refuse());
    await expect(status).toHaveText('Muted');
    await expect(page.getByText(/^Microphone blocked/)).toBeVisible();
    await press(page, 'Unmute');
    await expect(status).toHaveText('Listening');
    expect(await mics(page)).toEqual(['ended', 'live']);
    await page.evaluate(() => window.say());                                       // and it does hear
    await expect(status).toHaveText('Hearing you', { timeout: 8000 });
});

for (const [what, act] of [['Mute', page => press(page, 'Mute')], ['reading the page', page => press(page, 'Read')]]) {
    test(`Talk still starting takes ${what} at its word`, async ({ page }) => {
        const status = await readyToTalk(page, 1);
        await page.waitForFunction(() => window.asked === 1, null, { timeout: 20_000 });
        await press(page, 'Reader');
        await expect(status).toHaveText('Starting');
        await act(page);
        await expect(status).toHaveText('Muted');
        const reading = what !== 'Mute';
        if (reading) await page.waitForFunction(() => window.clip?.currentTime > .1);
        await page.evaluate(() => window.arrive());
        await expect.poll(() => mics(page)).toEqual(['ended']);
        await page.waitForTimeout(500);
        await expect(status).toHaveText('Muted');
        if (reading) expect(await page.evaluate(() => window.clip.paused)).toBe(false);
        await press(page, 'Unmute');
        await expect(status).toHaveText('Listening');
        expect(await mics(page)).toEqual(['ended', 'live']);
        if (reading) await page.waitForFunction(() => window.clip.paused);
        await page.evaluate(() => window.say());
        await expect(status).toHaveText('Hearing you', { timeout: 8000 });
    });
}

// The first Talk loads about 15 MB before it needs a microphone.
test('Talk still loading asks for no microphone while muted, and opens it when unmuted', async ({ page }) => {
    let load;
    const loading = new Promise(done => { load = done; });
    await page.route('**/vad/*.onnx', async route => { await loading; await route.continue(); });
    const wanted = page.waitForRequest('**/vad/*.onnx');
    const status = await readyToTalk(page);
    await wanted;
    await press(page, 'Reader');
    await press(page, 'Read');
    await expect(status).toHaveText('Muted');
    await page.waitForFunction(() => window.clip?.currentTime > .1);
    await press(page, 'Unmute');
    await expect(status).toHaveText('Starting');
    await page.waitForFunction(() => window.clip.paused);
    await press(page, 'Mute');
    await expect(status).toHaveText('Muted');
    load();
    await page.waitForTimeout(2000);
    expect(await mics(page)).toEqual([]);
    await press(page, 'Unmute');
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    expect(await mics(page)).toEqual(['live']);
});

test('Talk that fails to start leaves no microphone on', async ({ page }) => {
    await page.addInitScript(() => {
        const load = AudioWorklet.prototype.addModule;
        AudioWorklet.prototype.addModule = function (...args) { return window.mended ? load.apply(this, args) : Promise.reject(new DOMException('no', 'AbortError')); };
    });
    const status = await readyToTalk(page);
    await expect(page.getByText("The microphone couldn't start.")).toBeVisible({ timeout: 20_000 });
    await expect(status).toHaveCount(0);
    await expect.poll(() => mics(page)).toEqual(['ended']);
    await page.evaluate(() => { window.mended = true; });
    await press(page, 'Talk');
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    expect(await mics(page)).toEqual(['ended', 'live']);
});

test('Talk begun in a new chat goes on in the chat it makes, and in no other', async ({ page }) => {
    const status = await readyToTalk(page);
    const asked = [];
    page.on('request', r => { if (r.url().endsWith('/turns')) asked.push(new URL(r.url()).pathname.split('/').at(-2)); });
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    await openChat(page, 'Plain chat');                                            // nothing said yet
    await expect(status).toHaveCount(0);
    await expect.poll(() => mics(page)).toEqual(['ended']);

    await press(page, 'New chat');
    await press(page, 'Talk');
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    await page.evaluate(() => window.say());
    await expect(status).toHaveText('Speaking', { timeout: 20_000 });              // the new chat has its id by now
    expect(asked).toHaveLength(1);
    expect(['s-hill', 's-plain']).not.toContain(asked[0]);
    await openChat(page, 'Plain chat');
    await expect(status).toHaveCount(0);
    await expect.poll(() => mics(page)).toEqual(['ended', 'ended']);
});

test('End on a muted Talk leaves a reply being read aloud alone', async ({ page }) => {
    const status = await readyToTalk(page);
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    await press(page, 'End');
    await openChat(page, 'Plain chat');
    await press(page, 'Talk');
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    await page.getByTitle('Read aloud', { exact: true }).click();
    await page.waitForFunction(() => window.clip?.currentTime > .1);
    await expect(status).toHaveText('Muted');
    await press(page, 'End');
    await expect(status).toHaveCount(0);
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.clip.paused)).toBe(false);
});

// The browser's own voice has no clip: one cancel() silences whoever is using it.
test("End on a muted Talk leaves the page to the browser's own voice", async ({ page }) => {
    await page.addInitScript(() => {
        localStorage.setItem('neural-pdf-isLocalhost', 'false');
        const synth = { speaking: false, getVoices: () => [], addEventListener() {}, removeEventListener() {}, pause() {}, resume() {},
            speak() { this.speaking = true; }, cancel() { this.speaking = false; } };
        Object.defineProperty(window, 'speechSynthesis', { value: synth });
    });
    const status = await readyToTalk(page);
    await expect(status).toHaveText('Listening', { timeout: 20_000 });
    await press(page, 'Reader');
    await press(page, 'Read');
    await expect(status).toHaveText('Muted');
    await page.waitForFunction(() => window.speechSynthesis.speaking);
    await press(page, 'End');
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => window.speechSynthesis.speaking)).toBe(true);
});

test('a choice of projects waits for its first message, through another chat and a reload', async ({ page }) => {
    await start(page);
    await olderChats(page);
    await page.evaluate(() => localStorage.setItem('neural-pdf-selectedModel', '"ollama:test"'));
    await page.reload();
    await press(page, 'Chat');
    await openChat(page, 'Hill chat');
    await page.getByRole('button', { name: /^Chat settings/ }).click();
    await press(page, 'Project: Hill');
    await page.getByRole('menuitem', { name: /^Choose projects/ }).click();
    await page.getByRole('checkbox', { name: 'Harbor', exact: true }).check();
    await press(page, 'Use 2 projects');
    const chosen = page.getByRole('button', { name: 'Projects: Hill, Harbor' });
    await expect(chosen).toBeVisible();
    await openChat(page, 'Plain chat');
    await expect(chosen).toHaveCount(0);
    await openChat(page, 'Hill chat');
    await expect(chosen).toBeVisible();
    await page.reload();
    await press(page, 'Chat');
    await openChat(page, 'Hill chat');
    await expect(chosen).toBeVisible();
    const sent = page.waitForRequest(r => r.url().endsWith('/s-hill/turns'));
    await page.getByRole('textbox', { name: 'Message' }).fill('What do both say?');
    await page.keyboard.press('Enter');
    expect((await sent).postDataJSON().context).toMatchObject({ project_ids: ['hill', 'harbor'], project_id: null });
});

test.describe('with a finger', () => {
    test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });
    test('the window for choosing projects opens without the cursor in its search box', async ({ page }) => {
        await start(page);
        await page.getByRole('button', { name: /^View:/ }).click();
        await page.getByRole('menu').getByText('Chat', { exact: true }).click();
        await page.getByRole('button', { name: /^Chat settings/ }).click();
        const chip = page.getByRole('button', { name: 'No document', exact: true });
        await chip.click();
        await page.getByRole('menuitem', { name: /^Choose projects/ }).click();
        const picker = page.getByRole('dialog', { name: 'Projects for this chat' });
        await expect(picker).toBeFocused();                                        // the keyboard would cover the list
        await audit(page);
        await page.keyboard.press('Tab');
        await expect(picker.getByRole('searchbox')).toBeFocused();
        await page.keyboard.press('Escape');
        await expect(chip).toBeFocused();
    });
});

test("Talk on a phone held sideways keeps clear of the Library's own buttons", async ({ page }) => {
    await page.setViewportSize({ width: 568, height: 320 });
    await start(page);
    await mayTalk(page);
    await page.reload();
    const go = async name => {
        await page.getByRole('button', { name: /^View:/ }).click();
        await page.getByRole('menu').getByText(name, { exact: true }).click();
    };
    await go('Chat');
    await press(page, 'Talk');
    await expect(talkOn(page).getByRole('status').first()).toHaveText('Listening', { timeout: 20_000 });
    await go('Library');
    await page.waitForTimeout(400);                                                // it arrives with a little bounce
    await inReach(page, talkOn(page));
    const talk = await talkOn(page).boundingBox();
    for (const name of ['New project', 'New group']) {
        const button = await page.getByRole('button', { name }).boundingBox();
        expect(button.y + button.height, name).toBeLessThanOrEqual(talk.y);
    }
});

// The window for choosing projects opens from Talk's controls, which fold away by themselves: never with it open.
test('choosing projects during Talk on a phone outlasts talking, the clock and Escape', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await start(page);
    await mayTalk(page);
    await page.reload();
    await page.getByRole('button', { name: /^View:/ }).click();
    await page.getByRole('menu').getByText('Chat', { exact: true }).click();
    await page.getByRole('button', { name: 'Talk', exact: true }).click();
    const talk = page.getByRole('group', { name: 'Talk', exact: true }), says = talk.getByRole('status').first();       // the window has its own
    await expect(says).toHaveText('Listening', { timeout: 20_000 });
    const picker = page.getByRole('dialog', { name: 'Projects for this chat' });
    const open = async () => {
        await talk.getByRole('button', { name: 'No document' }).click();
        await page.getByRole('menuitem', { name: /^Choose projects/ }).click();
        await expect(picker).toBeVisible();
    };
    // Nothing said yet: Escape closes the window, not the conversation.
    await open();
    await page.keyboard.press('Escape');
    await expect(picker).toHaveCount(0);
    await expect(says).toHaveText('Listening');

    await open();
    await picker.getByRole('checkbox', { name: 'Hill', exact: true }).click();
    await page.evaluate(() => window.say());
    await expect(says).toHaveText('Hearing you', { timeout: 8000 });
    await expect(says).toHaveText('Speaking', { timeout: 15_000 });
    await page.waitForTimeout(9000);                                                 // longer than the controls stay by themselves
    await expect(picker.getByRole('checkbox', { name: 'Hill', exact: true })).toBeChecked();
    await picker.getByRole('button', { name: /^Use/ }).click();
    await expect(talk.getByRole('button', { name: 'Project: Hill' })).toBeVisible();
});

// The Reader's own play button on a phone is the look picked in Settings, and moves to the voice that reads the page.
for (const [look, width, height] of [['rings', 320, 640], ['grid', 320, 640], ['silk', 390, 844]]) {
    test(`the page is read from the ${look} button at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await trackPlayback(page);
        await start(page);
        await page.route('**/v1/synthesize', route => route.fulfill({ json: { audio_base64: wav(true) } }));
        await page.evaluate(id => localStorage.setItem('neural-pdf-readAloudButton', JSON.stringify(id)), look);
        await page.reload();
        await page.locator('input[type=file]').first().setInputFiles({
            name: 'log.md', mimeType: 'text/markdown', buffer: Buffer.from('The keeper writes the log.\n\n'.repeat(30)),
        });
        await expect(page.getByLabel('Page number', { exact: true })).toBeVisible();
        const bar = page.locator('.mobile-playback');
        await inReach(page, bar);
        const pictures = () => bar.locator('canvas').evaluate(async canvas => {
            const seen = new Set();
            for (let i = 0; i < 10; i++) { seen.add(canvas.toDataURL()); await new Promise(done => setTimeout(done, 50)); }
            return seen.size;
        });
        await expect.poll(pictures).toBe(1);                                             // still until it reads
        await page.getByRole('button', { name: 'Read aloud', exact: true }).click();
        await page.waitForFunction(() => window.clip?.currentTime > 0.1);
        await expect.poll(pictures).toBeGreaterThan(5);
        await inReach(page, bar);
        await audit(page);
        await page.getByRole('button', { name: 'Pause reading' }).click();
        await page.waitForFunction(() => window.clip.paused);
        await expect.poll(pictures).toBe(1);
    });
}

test('the read-aloud button is picked in Settings and moves to the voice until it is paused', async ({ page }) => {
    await trackPlayback(page);
    await start(page);
    await page.route('**/v1/chat/voice', route => route.fulfill({ json: { audio_base64: wav(true) } }));
    await page.route('**/v1/synthesize', route => route.fulfill({ json: { audio_base64: wav(true) } }));
    await page.evaluate(() => localStorage.setItem('neural-pdf-selectedModel', '"ollama:test"'));
    await page.reload();
    await page.getByTitle('Settings', { exact: true }).click();
    await page.getByRole('tab', { name: 'Appearance' }).click();
    const looks = page.getByRole('radiogroup', { name: 'Voice animation' });
    await expect(looks.getByRole('radio', { name: 'Rings of light' })).toBeChecked();
    await looks.getByText('Silk wave').click();
    await audit(page);
    await page.keyboard.press('Escape');
    await page.reload();
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await page.getByRole('textbox', { name: 'Message' }).fill('How often does it flash?');
    await page.getByTitle('Send (Enter)').click();
    await page.getByTitle('Read aloud', { exact: true }).click();
    await page.waitForFunction(() => window.clip?.currentTime > 0.1);

    // How many different pictures the button shows in half a second. Without a sound, Silk wave is one straight line.
    const pictures = () => page.getByRole('group', { name: 'Reply being read aloud' }).locator('canvas').evaluate(async canvas => {
        const seen = new Set();
        for (let i = 0; i < 10; i++) { seen.add(canvas.toDataURL()); await new Promise(done => setTimeout(done, 50)); }
        return seen.size;
    });
    await expect.poll(pictures).toBeGreaterThan(5);
    await page.getByRole('button', { name: 'Pause the read-aloud' }).click();
    await expect.poll(pictures).toBe(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.getByRole('button', { name: 'Resume the read-aloud' }).click();
    await page.waitForFunction(() => !window.clip.paused);
    await expect.poll(pictures).toBe(1);
});

test('the thinking level is picked in the message box and sent with the turn', async ({ page }) => {
    await start(page);
    await page.route('**/v1/settings/defaults', route => route.fulfill({ json: {
        values: { think: 'low', thinkMax: 'medium' }, epochs: {}, thinkOptions: ['off', 'low', 'medium'],
    } }));
    await page.evaluate(() => localStorage.setItem('neural-pdf-selectedModel', '"ollama:test"'));
    await page.reload();
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    const ask = async text => {
        await page.getByRole('textbox', { name: 'Message' }).fill(text);
        const sent = page.waitForRequest(request => request.url().endsWith('/turns'));
        await page.getByTitle('Send (Enter)').click();
        return (await sent).postDataJSON();
    };
    expect(await ask('First')).not.toHaveProperty('think');                        // nobody chose: the admin's default
    await page.getByRole('button', { name: /^Chat settings/ }).click();
    await page.getByRole('button', { name: 'Thinking: Low' }).click();
    await expect(page.getByRole('menuitemradio')).toHaveText([/^Off/, /^Low \(default\)/, /^Medium/]);
    await page.getByRole('menuitemradio', { name: /^Medium/ }).click();
    expect((await ask('Second')).think).toBe('medium');
    await page.reload();
    await expect(page.getByRole('button', { name: 'Thinking: Medium' })).toBeVisible();
});

test('a long list of profiles stays below the top bar on a phone held sideways', async ({ page }) => {
    await page.setViewportSize({ width: 844, height: 390 });
    await start(page);
    const profiles = ['Tutor', 'Critic', 'Storyteller', 'Reviewer', 'Coach', 'Cook', 'Gardener', 'Mechanic']
        .map((name, i) => ({ id: `p${i}`, name, description: '', isDefault: !i }));
    await page.route('**/v1/chat/profiles', route => route.fulfill({ json: { profiles } }));
    await page.getByRole('button', { name: /^View:/ }).click();
    await page.getByRole('menu').getByText('Chat', { exact: true }).click();
    await page.getByRole('button', { name: /^Chat settings/ }).click();
    await page.getByRole('button', { name: /^Talking to/ }).click();
    for (const name of [/^Tutor/, 'Mechanic']) await page.getByRole('menu').getByRole('menuitemradio', { name }).click({ trial: true });   // not covered
    const top = await page.locator('.chat-box .absolute.bottom-full').evaluate(menu => menu.getBoundingClientRect().top);
    expect(top).toBeGreaterThanOrEqual((await page.locator('header').first().boundingBox()).height);
});

for (const [width, height, resting] of [[1280, 800, 90], [390, 844, 70], [360, 640, 70]]) {
    test(`the message box is one line, with its settings behind one button, at ${width}px`, async ({ page }) => {
        await page.setViewportSize({ width, height });
        await start(page);
        await page.route('**/v1/settings/defaults', route => route.fulfill({ json: {
            values: { think: 'low', thinkMax: 'medium' }, epochs: {}, thinkOptions: ['off', 'low', 'medium'],
        } }));
        await mayTalk(page);
        await page.reload();
        if (width > 600) await page.getByRole('button', { name: 'Chat', exact: true }).click();
        else {
            await page.getByRole('button', { name: /^View:/ }).click();
            await page.getByRole('menu').getByText('Chat', { exact: true }).click();
        }
        const box = page.locator('.chat-input'), input = page.getByRole('textbox', { name: 'Message' });
        const tall = async () => (await box.boundingBox()).height;
        const settings = page.getByRole('button', { name: /^Chat settings/ });
        await expect(page.getByRole('button', { name: 'Speak a message' })).toBeVisible();
        expect(await tall()).toBeLessThanOrEqual(resting);
        await expect(page.getByRole('button', { name: 'Talk', exact: true })).toBeInViewport({ ratio: 1 });

        await input.fill('Hello');                                                  // short: still one line
        expect(await tall()).toBeLessThanOrEqual(resting);
        await input.fill('What does the keeper check before the lamp is lit, and where is it written down? Compare both notebooks.');
        await expect.poll(async () => (await input.boundingBox()).width).toBeGreaterThan((await box.boundingBox()).width * .8 - 80);
        await expect(input).toBeFocused();
        expect(await input.evaluate(el => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(1);         // all of it shows
        await expect(page.getByTitle('Send (Enter)')).toBeInViewport({ ratio: 1 });
        await input.fill('');
        await expect.poll(tall).toBeLessThanOrEqual(resting);

        await settings.focus();
        await page.keyboard.press('Space');
        for (const name of ['No document', 'Thinking: Low', 'Speaking: Auto']) {
            await page.getByRole('button', { name, exact: true }).click();
            const menu = page.getByRole('menu');
            await expect(menu).toBeInViewport({ ratio: 1 });
            await page.keyboard.press('Escape');
            await expect(menu).toHaveCount(0);
        }
        await audit(page);
        await page.reload();                                                        // left open: opens open
        await expect(page.getByRole('button', { name: 'Thinking: Low' })).toBeVisible();
        await settings.click();
        await expect(page.getByRole('button', { name: 'Thinking: Low' })).toHaveCount(0);
        await audit(page);
    });
}

test('chat limits a course to a folder and leaves solutions out', async ({ page }) => {
    await start(page);
    await page.route('**/v1/projects/hill/documents', route => route.fulfill({ json: [
        { id: 'one', name: 'course/starter/lesson.md' },
        { id: 'two', name: 'course/solution/lesson.md' },
    ] }));
    await page.getByRole('button', { name: 'Chat', exact: true }).click();
    await page.locator('select:visible').selectOption('ollama:test');
    await page.getByRole('button', { name: /^Chat settings/ }).click();
    await page.getByRole('button', { name: 'No document', exact: true }).click();
    await page.getByText('Choose projects or groups…').click();
    await page.getByRole('button', { name: 'Files in Hill' }).click();
    await page.getByRole('checkbox', { name: 'course/starter/', exact: true }).check();
    await page.getByRole('button', { name: 'Use 1 project' }).click();
    await page.locator('textarea:visible').fill('Explain the starter');
    const sent = page.waitForRequest(request => request.url().endsWith('/turns'));
    await page.getByTitle('Send (Enter)').click();
    const { context } = (await sent).postDataJSON();
    expect(context.project_ids).toEqual(['hill']);
    expect(context.project_files).toEqual({ hill: ['one'] });
});

test('course folders and relative links on a phone', async ({ page }) => {
    await start(page);
    const course = { id: 'hill', name: 'Hill', my_role: 'reader', can: {} };
    await page.route('**/v1/projects/hill', route => route.fulfill({ json: course }));
    await page.route('**/v1/projects/hill/documents', route => route.fulfill({ json: [
        { id: 'one', name: 'course/README.md', doc_id: projects[0].doc_id, version: 1, state: 'indexed' },
        { id: 'two', name: 'course/modules/README.md', doc_id: projects[1].doc_id, version: 1, state: 'indexed' },
    ] }));
    await page.route('**/v1/docs/*/file', route => route.fulfill({ contentType: 'text/markdown',
        body: route.request().url().includes(projects[0].doc_id) ? '[First lesson](modules/README.md)' : '# Lesson overview' }));
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await page.getByRole('tab', { name: 'Projects' }).click();
    await page.getByRole('button', { name: 'Open project Hill' }).click();
    await page.setViewportSize({ width: 360, height: 720 });
    await page.getByRole('button', { name: /^course\s*2$/ }).click();
    await expect(page.getByRole('button', { name: /^modules\s*1$/ })).toBeVisible();
    await page.getByRole('button', { name: 'Open course/README.md' }).click();
    await page.getByRole('link', { name: 'First lesson' }).click();
    await expect(page.getByRole('heading', { name: 'Lesson overview' }).first()).toBeVisible();
});

test('appearance preserves Classic, recolours the controls and loads the forest only on start screens', async ({ page }) => {
    const assets = [];
    page.on('request', req => { if (req.url().includes('/appearance/')) assets.push(req.url()); });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await start(page);
    await expect(page.getByText('From Library', { exact: true })).toBeVisible();
    expect(assets).toEqual([]);
    const settings = async () => {
        await page.getByTitle('Settings', { exact: true }).click();
        await page.getByRole('tab', { name: 'Appearance' }).click();
    };
    await settings();
    const theme = page.getByRole('combobox', { name: 'Theme', exact: true });
    await expect(theme).toHaveValue('classic');
    await theme.selectOption('both');
    const forest = page.locator('iframe[title="Forest landscape"]');
    await expect(forest).toHaveAttribute('src', /polarbear/);
    await page.getByLabel('Dark mode', { exact: true }).click();
    await expect(forest).toHaveAttribute('src', /blackforest&dark/);
    await page.reload();
    await expect(forest).toHaveAttribute('src', /blackforest&dark/);
    // The page and the forest's own page load the colours separately: a difference would show as a seam.
    for (const place of [page.locator('html'), forest.contentFrame().locator('html')]) await expect(place).toHaveCSS('--water', '#172a27');
    const reader = page.getByRole('button', { name: 'Reader', exact: true }).first();
    await expect(reader).toHaveCSS('background-color', 'rgb(255, 195, 122)');     // lamp light, under dark text
    await expect(reader).toHaveCSS('color', 'rgb(42, 23, 0)');
    await settings();
    await page.getByRole('button', { name: 'Forest on start screens' }).click();
    await expect(forest).toHaveCount(0);
    await theme.selectOption('classic');
    await expect(page.locator('html')).not.toHaveAttribute('data-look');
    await expect(reader).toHaveCSS('background-color', 'rgb(0, 115, 104)');
    await theme.selectOption('blackforest');
    await page.getByRole('button', { name: 'Forest on start screens' }).click();
    await page.keyboard.press('Escape');
    await expect(forest).toHaveCount(1);
    await page.setViewportSize({ width: 390, height: 844 });
    await audit(page);
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'sample.txt', mimeType: 'text/plain', buffer: Buffer.from('A quiet reading page.'),
    });
    await expect(forest).toHaveCount(0);
});

test('static tour compares two identically named files without an API', async ({ page }) => {
    const requests = [];
    page.on('request', request => requests.push(new URL(request.url()).pathname));
    await page.setViewportSize({ width: 360, height: 800 });
    await page.emulateMedia({ reducedMotion: 'reduce', colorScheme: 'light' });
    await page.goto('/showcase/index.html');
    await page.getByRole('button', { name: /Harbor · README/ }).click();
    await expect(page.locator('blockquote')).toHaveText('The harbor lighthouse flashes twice every 30 seconds.');
    await page.getByRole('button', { name: 'Harbor', exact: true }).click();
    await expect(page.locator('blockquote')).toBeHidden();
    await expect(page.locator('#answer')).toContainText('no light');
    await page.getByRole('button', { name: /Hill · README/ }).click();
    await expect(page.locator('blockquote')).toContainText('45 seconds');
    await expect(page.getByRole('button', { name: 'Hill', exact: true })).toBeDisabled();
    await audit(page);
    await page.getByRole('button', { name: 'Use Black Forest' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await audit(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
    expect(requests.some(path => path.startsWith('/v1/'))).toBe(false);
});

async function previewPythonError(page) {
    await start(page);
    await page.route('**/v1/projects/hill', route => route.fulfill({
        json: { id: 'hill', name: 'Hill', my_role: 'reader', can: {} },
    }));
    await page.route('**/v1/projects/hill/documents', route => route.fulfill({ json: [
        { id: 'one', name: 'lesson.py', doc_id: projects[0].doc_id, version: 1, state: 'indexed' },
    ] }));
    await page.route('**/v1/docs/*/file', route => route.fulfill({
        contentType: 'text/plain', body: "print('sample output')\nraise ValueError('sample detail')",
    }));
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await page.getByRole('tab', { name: 'Projects' }).click();
    await page.getByRole('button', { name: 'Open project Hill' }).click();
    await page.getByRole('button', { name: 'Preview', exact: true }).click();
    await page.getByText('Open Python playground').click();
    await page.setViewportSize({ width: 360, height: 720 });
    await page.getByText('Run Python', { exact: true }).click();
    await page.getByText('Review error for chat').click({ timeout: 15000 });
}

test('Python error review transfers only edited text and waits for Send', async ({ page }) => {
    const turns = [];
    page.on('request', request => {
        if (request.url().endsWith('/turns')) turns.push(request.postDataJSON());
    });
    await previewPythonError(page);
    const review = page.getByLabel('Message for a new chat');
    await expect(review).toHaveValue(/ValueError on line 2/);
    expect(await review.inputValue()).not.toMatch(/sample|lesson\.py|Traceback/);
    await review.fill('Explain ValueError in simple terms.');
    await page.getByText('Open draft in Chat').click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('Explain ValueError in simple terms.');
    await page.getByRole('button', { name: 'Show Sidebar' }).click();
    await page.locator('select:visible').selectOption('ollama:test');
    await page.getByRole('button', { name: 'Close sidebar' }).click();
    expect(turns).toHaveLength(0);
    await page.getByTitle('Send (Enter)').click();
    await expect.poll(() => turns.length).toBe(1);
    expect(turns[0].message).toMatchObject({ content: 'Explain ValueError in simple terms.', attachments: [] });
    expect(turns[0].context).toMatchObject({ project_id: null, doc_id: null });
    expect(turns[0].context.project_ids).toBeUndefined();
    expect(turns[0].context.library).toBeFalsy();
});

test('Python error review preserves an existing chat draft', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('neural-pdf-chatDraft@test', JSON.stringify('Original draft')));
    await previewPythonError(page);
    await expect(page.getByText('Open draft in Chat')).toBeDisabled();
    await page.getByRole('button', { name: 'Cancel', exact: true }).click();
    await expect(page.getByLabel('Message for a new chat')).toHaveCount(0);
    await page.getByRole('button', { name: 'View: Library' }).click();
    await page.getByRole('menuitemradio', { name: 'Chat' }).click();
    await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('Original draft');
});

test('Python workspace imports selected modules only and refuses a changed version', async ({ page }) => {
    await start(page);
    const docs = ['main.py', 'util.py', 'parts/math_ops.py', 'extra.py'].map((name, i) => ({
        id: String(i), name, doc_id: String(i).repeat(64), version: 1, state: 'indexed',
    }));
    const reads = [];
    let denyHelper = false;
    const sources = [
        "from util import answer\nimport os\nprint(answer, os.path.exists('extra.py'))",
        'from parts.math_ops import double\nanswer = double(21)',
        'def double(n): return n * 2',
    ];
    await page.route('**/v1/projects/hill', route => route.fulfill({
        json: { id: 'hill', name: 'Hill', my_role: 'reader', can: {} },
    }));
    await page.route('**/v1/projects/hill/documents', route => route.fulfill({ json: docs }));
    await page.route('**/v1/docs/*/file', route => {
        const index = docs.findIndex(doc => route.request().url().includes(doc.doc_id));
        reads.push(index);
        if (denyHelper && index === 1) return route.fulfill({status: 404, json: {}});
        return route.fulfill({ contentType: 'text/plain', body: sources[index] || '' });
    });
    await page.getByRole('button', { name: 'Library', exact: true }).click();
    await page.getByRole('tab', { name: 'Projects' }).click();
    await page.getByRole('button', { name: 'Open project Hill' }).click();
    await page.getByRole('button', { name: 'Open main.py' }).locator('..').getByText('Preview').click();
    await page.getByText('Open Python playground').click();
    await page.setViewportSize({ width: 360, height: 720 });
    await page.getByRole('checkbox', { name: 'util.py' }).check();
    await page.getByRole('checkbox', { name: 'parts/math_ops.py' }).check();
    expect([...new Set(reads)]).toEqual([0]);
    reads.length = 0; // StrictMode can mount the entry preview twice.
    const run = page.getByText('Run Python', { exact: true });
    await run.click();
    await expect(page.getByLabel('Python output')).toHaveText('42 False', { timeout: 15000 });
    await audit(page);
    expect(reads).toEqual([1, 2]);
    docs[1].version = 2;
    await run.click();
    await expect(page.getByText(/A selected file changed or is unavailable/)).toBeVisible();
    expect(reads).toEqual([1, 2]);
    docs[1].version = 1;
    denyHelper = true;
    await run.click();
    await expect.poll(() => reads.length).toBe(3);
    await expect(page.getByText(/A selected file changed or is unavailable/)).toBeVisible();
    expect(reads).toEqual([1, 2, 1]);
    await page.getByText('Clear selection').click();
    await run.click();
    await expect(page.getByLabel('Python output')).toContainText('ModuleNotFoundError');
    expect(reads).toEqual([1, 2, 1]);
});

test('standalone Python starts without a file and closing stops the worker', async ({page}) => {
    await start(page);
    await page.setViewportSize({width: 360, height: 720});
    const launch = page.getByRole('button', {name: 'Python playground', exact: true});
    await launch.click();
    const dialog = page.getByRole('dialog', {name: 'Python playground'});
    await expect(dialog.getByLabel('Python working copy')).toHaveValue(/Hello, Python/);
    await expect(page.locator('iframe[title="Isolated Python worker"]')).toHaveCount(0);
    await audit(page);
    await dialog.getByLabel('Python working copy').fill('while True: pass');
    await dialog.getByRole('button', {name: 'Run Python'}).click();
    await expect(dialog.getByText('Running', {exact:true})).toBeVisible({timeout:15000});
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);
    await expect(page.locator('iframe[title="Isolated Python worker"]')).toHaveCount(0);
    await expect(launch).toBeFocused();
    await page.setViewportSize({width: 1280, height: 800});
    await page.getByRole('button', {name: 'Library', exact: true}).click();
    await page.getByRole('tab', {name: 'Playground'}).click();
    await page.getByRole('button', {name: 'Run Python'}).click();
    await expect(page.getByLabel('Python output')).toHaveText('Hello, Python!');
});

test('Reader opens local Python with original indentation and never executes on open', async ({page}) => {
    await start(page);
    const source = 'def greet():\n    print("local")\n\ngreet()\n';
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'greeting.py', mimeType: 'text/x-python', buffer: Buffer.from(source),
    });
    await page.getByRole('button', {name: 'Run Python for greeting.py'}).click();
    const dialog = page.getByRole('dialog', {name: 'Python playground'});
    await expect(dialog.getByLabel('Python working copy')).toHaveValue(source);
    await expect(dialog.getByLabel('Python output')).toHaveCount(0);
    await dialog.getByRole('button', {name: 'Run Python', exact:true}).click();
    await expect(dialog.getByLabel('Python output')).toHaveText('local', {timeout:15000});
    await dialog.getByLabel('Python working copy').fill('print("changed")');
    await dialog.getByRole('button', {name: 'Close playground'}).click();
    await page.getByRole('button', {name: 'Run Python for greeting.py'}).click();
    await expect(dialog.getByLabel('Python working copy')).toHaveValue(source);
});

test('project Python shortcuts and Reader keep helper selection explicit', async ({page}) => {
    await start(page);
    const docs = ['main.py', 'helper.py', 'solution/main.py', 'notes.txt'].map((name, i) => ({
        id: String(i), name, doc_id: String(i).repeat(64), version: 1, state: 'indexed',
    }));
    const source = 'from helper import answer\nprint(answer)';
    const reads = [];
    await page.route('**/v1/projects/hill', route => route.fulfill({
        json: { id: 'hill', name: 'Hill', my_role: 'reader', can: {} },
    }));
    await page.route('**/v1/projects/hill/documents', route => route.fulfill({ json: docs }));
    await page.route('**/v1/docs/*/file', route => {
        const index = docs.findIndex(doc => route.request().url().includes(doc.doc_id));
        reads.push(index);
        return route.fulfill({contentType: 'text/plain', body: [source, 'answer = 42', 'print("solution")', 'notes'][index]});
    });
    await page.getByRole('button', {name: 'Library', exact: true}).click();
    await page.getByRole('button', {name: 'Open project Hill'}).click();
    await expect(page.getByRole('button', {name: 'Playground for notes.txt'})).toHaveCount(0);
    await page.getByRole('button', {name: 'Playground for main.py'}).click();
    const editor = page.getByLabel('Python working copy');
    await expect(editor).toHaveValue(source);
    await page.getByRole('button', {name: 'Close playground'}).click();
    await page.getByRole('tab', {name: 'Playground'}).click();
    await expect(page.getByLabel('Python script')).toHaveValue('');
    expect([...new Set(reads)]).toEqual([0]);
    await page.getByLabel('Python script').selectOption({label: 'solution/main.py'});
    const active = page.locator('.cm-content:visible');
    await expect(active).toContainText('print("solution")');
    await active.press('Control+End');
    await page.keyboard.type(' # draft');
    await page.getByLabel('Python script').selectOption('');
    await expect(active).toContainText('Hello, Python');
    await page.getByLabel('Python script').selectOption({label: 'solution/main.py'});
    await expect(active).toContainText('# draft');
    await page.getByRole('tab', {name: 'Documents'}).click();
    await page.getByRole('button', {name: 'Open main.py'}).click();
    await page.getByRole('button', {name: 'Run Python for main.py'}).click();
    await expect(editor).toHaveValue(source);
    expect(reads).not.toContain(1);
    await page.getByRole('checkbox', {name: 'helper.py'}).check();
    await page.getByRole('dialog').getByRole('button', {name: 'Run Python', exact: true}).click();
    await expect(page.getByLabel('Python output')).toHaveText('42', {timeout:15000});
});

test('Python workspace formats on demand, undoes and locates an error on a phone', async ({page}) => {
    await start(page);
    await page.setViewportSize({width: 360, height: 740});
    await page.goto('/?playground');
    const editor = page.locator('.cm-content');
    await expect(editor).toContainText('Hello, Python');
    expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await editor.press('Control+a');
    await page.keyboard.insertText('n=0\nprint(1/n)');
    await page.getByRole('button', {name: 'Format code'}).click();
    await expect(editor).toContainText('n = 0', {timeout: 15000});
    await editor.press('Control+z');
    await expect(editor).toContainText('n=0');
    await expect(page.locator('iframe[title="Isolated Python worker"]')).toHaveCount(0);
    await page.getByRole('button', {name: 'Run Python'}).click();
    await page.getByText('Go to line 2').click({timeout: 15000});
    await expect(page.getByText('Ln 2, Col 1')).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByText('Download copy').click();
    const copy = await download;
    expect(copy.suggestedFilename()).toBe('playground.py');
    expect(readFileSync(await copy.path(), 'utf8')).toBe('n=0\nprint(1/n)');
    await editor.press('Control+a');
    await page.keyboard.insertText('if (');
    await page.getByText('Format code').click();
    await expect(page.getByText('Could not format. Check Python syntax.')).toBeVisible();
    await expect(editor).toContainText('if (');
});

test('Python project mounts only chosen lab fixtures and preserves binary bytes', async ({page}) => {
    await start(page);
    const names = ['starter/check.py', 'starter/tool.py', 'starter/numbers.csv', 'fixtures/map.json',
        'fixtures/sample.bin', 'fixtures/image.raw', 'solution/answer.py', 'fixtures/skip.json'];
    const docs = names.map((name, i) => ({
        id: String(i), name: 'lab/' + name, doc_id: String(i).repeat(64), version: 1,
        state: /\.(csv|bin|raw)$/.test(name) ? 'attachment' : 'indexed',
    }));
    const sources = [`from pathlib import Path
import csv, json, tool
folder = Path(__file__).parent.parent / "fixtures"
assert not (folder / "skip.json").exists()
assert not (folder.parent / "solution").exists()
print(tool.value, next(csv.reader(open("numbers.csv")))[1],
      json.loads((folder / "map.json").read_text())["x"],
      (folder / "sample.bin").read_bytes().hex(), (folder / "image.raw").read_bytes()[:2].hex())`,
    'value = 7', 'a,8', '{"x":9}', Buffer.from([0, 255]), Buffer.from([128, 10, ...Array(62).fill(0), 65])];
    const reads = [];
    await page.route('**/v1/projects/hill', r => r.fulfill({json: {id:'hill', name:'Hill', my_role:'reader', can:{}}}));
    await page.route('**/v1/projects/hill/documents', r => r.fulfill({json:docs}));
    await page.route('**/v1/docs/*/file', r => {
        const i = docs.findIndex(d => r.request().url().includes(d.doc_id));
        reads.push(i);
        return r.fulfill({body: sources[i] ?? ''});
    });
    await page.getByRole('button', {name:'Library', exact:true}).click();
    await page.getByRole('button', {name:'Open project Hill'}).click();
    await page.getByRole('tab', {name:'Playground'}).click();
    await page.getByLabel('Python script').selectOption({label:'lab/starter/check.py'});
    await expect(page.locator('.cm-content:visible')).toContainText('import csv');
    for (const name of ['tool.py', 'numbers.csv', '../fixtures/map.json', '../fixtures/sample.bin', '../fixtures/image.raw']) {
        await page.getByRole('checkbox', {name}).check();
    }
    await expect(page.getByRole('checkbox', {name:/answer.py/})).toHaveCount(0);
    expect([...new Set(reads)]).toEqual([0]);
    reads.length = 0;
    const run = page.getByRole('button', {name:'Run Python', exact:true});
    await run.click();
    await expect(page.getByLabel('Python output')).toHaveText('7 8 9 00ff 800a', {timeout:15000});
    expect(reads).toEqual([1,2,3,4,5]);
    await expect(page.getByText('Inspect binary data')).toHaveCount(0);
    reads.length = 0;
    await page.getByRole('button', {name:'Run with trace'}).click();
    await page.getByText('Inspect binary data').click({timeout:15000});
    await page.getByRole('button', {name:'Byte 1 hex FF'}).click();
    await expect(page.getByText('Byte 1 · 0xFF · 255 · 11111111')).toBeVisible();
    await page.getByRole('combobox', {name:'Selected file', exact:true}).selectOption({label:'../fixtures/image.raw'});
    await expect(page.getByText('Byte 0 · 0x80 · 128 · 10000000')).toBeVisible();
    await page.getByLabel('Byte offset').fill('64');
    await page.getByRole('button', {name:'Jump to byte'}).click();
    await expect(page.getByText('Byte 64 · 0x41 · 65 · 01000001')).toBeVisible();
    await page.getByRole('button', {name:'Previous bytes'}).click();
    await expect(page.getByRole('button', {name:'Byte 0 hex 80'})).toHaveAttribute('aria-pressed', 'true');
    expect(reads).toEqual([1,2,3,4,5]);
    docs[5].version++;
    await run.click();
    await expect(page.getByText(/A selected file changed or is unavailable/)).toBeVisible();
    expect(reads).toEqual([1,2,3,4,5]);
});

test('Learn and Code runs a selected Python test against edits and reveals the solution only on request', async ({page}) => {
    await page.setViewportSize({width: 1600, height: 950});
    await start(page);
    const docs = ['lesson.md', 'starter/calc.py', 'starter/test_calc.py', 'solution/calc.py'].map((name,i) => ({
        name, id: String(i), doc_id: String(i).repeat(64), state: 'indexed', version: 1,
    }));
    const reads = [];
    const sources = ['# Add two numbers\n\nImplement addition.', 'def add(a,b): return 0',
        'from calc import add\nassert add(1,2) == 3\nprint("addition passed")', 'def add(a,b): return sum([a,b])'];
    await page.route('**/v1/projects/hill', r => r.fulfill({json:{id:'hill', name:'Hill', my_role:'reader', can:{}}}));
    await page.route('**/v1/projects/hill/documents', r => r.fulfill({json:docs}));
    await page.route('**/v1/docs/*/file', r => {
        const i = docs.findIndex(d => r.request().url().includes(d.doc_id));
        reads.push(i);
        return r.fulfill({body:sources[i], contentType:'text/plain'});
    });
    await page.getByRole('button', {name:'Library', exact:true}).click();
    await page.getByRole('button', {name:'Open project Hill'}).click();
    await page.getByRole('button', {name:'Open lesson.md'}).click();
    await page.getByRole('button', {name:'Learn and Code'}).click();
    const pane = page.getByRole('complementary', {name:'Coding workspace'});
    const lesson = page.getByRole('region', {name:'Document pages'});
    await expect(lesson).toBeVisible();
    await expect(pane).toBeVisible();
    expect((await pane.boundingBox()).x).toBeGreaterThan((await lesson.boundingBox()).x);
    await pane.getByLabel('Python script').selectOption({label:'starter/calc.py'});
    const editor = pane.locator('.cm-content:visible');
    await expect(editor).toContainText('return 0');
    await expect(page.getByText('Read Selection', {exact:true})).toBeHidden();
    await pane.getByText(/Include project files and tests/).click();
    await pane.getByRole('checkbox', {name:'test_calc.py'}).check();
    expect(reads).not.toContain(2);
    const run = pane.getByRole('button', {name:/Run tests/});
    await run.click();
    await expect(pane.getByLabel('Python output')).toContainText('AssertionError', {timeout:15000});
    await pane.getByText('Give me a hint').filter({visible:true}).click();
    await expect(pane.getByText(/first failing assertion/)).toBeVisible();
    await editor.press('Control+a');
    await page.keyboard.insertText('def add(a,b): return a+b');
    await run.click();
    await expect(pane.getByLabel('Python output')).toHaveText('addition passed', {timeout:15000});
    expect(reads).not.toContain(3);
    await pane.getByText('Reveal solution for comparison').click();
    await expect(pane.getByText('def add(a,b): return sum([a,b])')).toBeVisible();
    await pane.getByText('Hide solution').click();
    await expect(editor).toContainText('return a+b');
    expect(reads.filter(i => i === 3)).toHaveLength(1);
});

test('Learn and Code preserves audio and edits across narrow screen switches', async ({page}) => {
    await page.setViewportSize({width:360, height:740});
    await trackPlayback(page);
    await start(page);
    await page.locator('input[type=file]').first().setInputFiles({
        name: 'lesson.txt', mimeType:'text/plain', buffer:Buffer.from('Listen to this lesson while experimenting with Python.'),
    });
    await page.getByRole('navigation', {name:'Reading controls'}).getByRole('button', {name:'Read aloud'}).click();
    await page.waitForFunction(() => window.clip?.currentTime > 0.1);
    await page.evaluate(() => { window.lessonClip = window.clip; });
    await page.getByRole('button', {name:'Learn and Code'}).click();
    const editor = page.locator('.cm-content');
    await editor.press('Control+a');
    await page.keyboard.insertText('print(42)');
    await page.getByRole('button', {name:'Lesson', exact:true}).click();
    await expect(editor).toBeHidden();
    await expect(page.getByRole('region', {name:'Document pages'})).toBeVisible();
    await page.getByRole('button', {name:'Code', exact:true}).click();
    await expect(editor).toContainText('print(42)');
    expect(await page.evaluate(() => window.clip === window.lessonClip && !window.clip.paused)).toBe(true);
    expect(await page.locator('aside[aria-label="Coding workspace"]').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('Learn and Code offers the selected project scripts beside a PDF lesson', async ({page}) => {
    await page.setViewportSize({width:1600, height:900});
    await page.setContent('<p>Lesson one</p>');
    const pdf = await page.pdf();
    const id = createHash('sha256').update(pdf).digest('hex');
    await start(page, true, 1, false, pdf);
    await page.route('**/v1/projects/hill', r => r.fulfill({json:{id:'hill', name:'Hill', my_role:'reader', can:{}}}));
    await page.route('**/v1/projects/hill/documents', r => r.fulfill({json:[
        {id:'a', name:'lesson.pdf', doc_id:id, state:'indexed', version:1},
        {id:'b', name:'exercise.py', doc_id:'b'.repeat(64), state:'indexed', version:1},
    ]}));
    await page.getByRole('button', {name:'Library', exact:true}).click();
    await page.getByRole('button', {name:'Open project Hill'}).click();
    await page.getByRole('button', {name:'Open lesson.pdf'}).click();
    await page.getByRole('button', {name:'Learn and Code'}).click();
    await expect(page.getByLabel('Python script')).toContainText('exercise.py');
    await expect(page.locator('[data-reading-pane] canvas')).toBeVisible();
});

test('Python drafts are opt-in, scoped to the learner and resumable in Learn and Code', async ({page}) => {
    test.setTimeout(60000);
    await page.setViewportSize({width:1500, height:920});
    await start(page);
    const script = {id:'one', name:'add.py', doc_id:'1'.repeat(64), version:1, state:'indexed'};
    const lesson = {id:'two', name:'lesson.md', doc_id:'2'.repeat(64), version:1, state:'indexed'};
    await page.route('**/v1/projects/hill', r => r.fulfill({json:{id:'hill', name:'Hill', my_role:'reader', can:{}}}));
    await page.route('**/v1/projects/hill/documents', r => r.fulfill({json:[script,lesson]}));
    await page.route('**/v1/docs/*/file', r => r.fulfill({body:r.request().url().includes(script.doc_id)
        ? 'print("original")' : '# Lesson'}));
    const openProject = async (reader = false) => {
        await page.getByRole('button', {name:'Library', exact:true}).click();
        await page.getByRole('button', {name:'Open project Hill'}).click();
        if (reader) {
            await page.getByRole('button', {name:'Open lesson.md'}).click();
            await page.getByRole('button', {name:'Learn and Code'}).click();
        } else await page.getByRole('tab', {name:'Playground'}).click();
        await page.getByLabel('Python script').selectOption({label:'add.py'});
        await expect(editor).toContainText('original');
    };
    const editor = page.locator('.cm-content:visible');
    const button = name => page.getByRole('button', {name, exact:true});
    const replace = async text => {
        await editor.press('Control+a');
        await page.keyboard.insertText(text);
    };
    const saved = () => page.evaluate(() => Object.keys(localStorage).filter(key => key.startsWith('nr-python-v1:')));
    await openProject();
    await replace('print(40)');
    expect(await saved()).toHaveLength(0);
    await button('Save and autosave draft').click();
    await replace('print(41)');
    await button('Mark complete').click();
    await expect(page.getByText(/My progress · 1 saved · 1 complete/)).toBeVisible();
    await button('Pause autosave').click();
    await replace('print("unsaved")');
    await page.reload();
    await openProject(true);
    await button('Resume draft').click();
    await expect(editor).toContainText('print(41)');
    await expect(page.locator('iframe[title="Isolated Python worker"]')).toHaveCount(0);
    await replace('print(42)');
    await expect(page.getByText(/My progress · 1 saved · 0 complete/)).toBeVisible();
    await page.route('**/v1/auth/me', r => r.fulfill({json:{id:'second',role:'member',capabilities:['reader','chat']}}));
    await page.reload();
    await openProject();
    await expect(button('Resume draft')).toHaveCount(0);
    await expect(button('Save and autosave draft')).toBeVisible();
    await page.unroute('**/v1/auth/me');
    await page.reload();
    await openProject();
    await button('Resume draft').click();
    await expect(editor).toContainText('print(42)');
    page.once('dialog', d => d.accept());
    await button('Clear draft').click();
    await expect(editor).toContainText('print(42)');
    await replace('print(43)');
    expect(await saved()).toHaveLength(0);
    await button('Save and autosave draft').click();
    script.version++;
    await page.reload();
    await openProject();
    await expect(page.getByText('Draft from another version')).toBeVisible();
    await expect(button('Resume draft')).toHaveCount(0);
    const download = page.waitForEvent('download');
    await button('Download previous draft').click();
    const old = await download;
    expect(old.suggestedFilename()).toBe('previous-draft.txt');
    expect(readFileSync(await old.path(), 'utf8')).toBe('print(43)');
    await page.getByText(/My progress/).click();
    page.once('dialog', d => d.accept());
    await button('Clear project drafts and progress').click();
    expect(await saved()).toHaveLength(0);
});

test('Python execution replay steps through a loop, records errors and bounds large runs', async ({page}) => {
    test.setTimeout(60000);
    await start(page);
    await page.setViewportSize({width:360, height:760});
    await page.goto('/?playground');
    const editor = page.locator('.cm-content');
    const trace = page.getByRole('button', {name:'Run with trace'});
    const panel = page.getByRole('region', {name:'Execution replay'});
    const edit = async code => {
        await editor.press('Control+a');
        await page.keyboard.insertText(code);
    };
    await edit('total = 0\nfor i in range(3):\n    total += i\nprint(total)');
    await trace.click();
    await expect(page.getByLabel('Python output')).toHaveText('3', {timeout:15000});
    await expect(panel.getByText(/Before line 1/)).toBeVisible();
    await panel.getByText('Next step').click();
    await expect(panel.getByText(/visit 1 of 4/)).toBeVisible();
    await panel.getByText('Next visit').click();
    await panel.getByText('Next visit').click();
    await expect(panel.getByText(/visit 3 of 4/)).toBeVisible();
    await expect(panel.getByText('0 → 1')).toBeVisible();
    await panel.getByText('Previous step').click();
    await expect(panel.getByText(/Before line 3/)).toBeVisible();
    await expect(page.locator('.cm-recorded-line')).toHaveText(/total \+= i/);
    expect(await page.locator('main').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
    await edit('x = 0\nprint(1/x)');
    await expect(panel).toHaveCount(0);
    await trace.click();
    await expect(page.getByLabel('Python output')).toContainText('ZeroDivisionError', {timeout:15000});
    await panel.getByLabel('Recorded step').press('End');
    await panel.getByText('Previous step').click();
    await expect(panel.getByText('Exception at line 2', {exact:false})).toBeVisible();
    await edit('for i in range(500):\n    x = i\nprint(x)');
    await trace.click();
    await expect(page.getByLabel('Python output')).toHaveText('499', {timeout:15000});
    await expect(panel.getByText(/Recording limit reached/)).toBeVisible();
    await expect(panel.getByText(/Step 1 of 200/)).toBeVisible();
    await panel.getByText('Clear trace').click();
    await expect(panel).toHaveCount(0);
    await expect(page.getByLabel('Python output')).toHaveText('499');
});

test('The picture of the sign-in account appears by itself, and comes back after a removal', async ({ page }) => {
    const me = { id: 'test', role: 'member', email: 'reader@example.org', name: 'Ada Example', capabilities: ['reader', 'chat'],
        avatar_url: null, avatar_source: 'provider', provider_picture: true, avatar_pending: true };
    const theirs = '/v1/users/test/avatar?v=1';
    const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==', 'base64');
    let refused = true;
    await start(page);
    await page.route('**/v1/auth/me', route => route.fulfill({ json: me }));
    await page.route('**/v1/users/test/avatar*', route => route.fulfill({ contentType: 'image/png', body: pixel }));
    await page.route('**/v1/auth/me/avatar', route => {
        Object.assign(me, { avatar_url: null, avatar_source: 'none' });
        return route.fulfill({ status: 204 });
    });
    await page.route('**/v1/auth/me/avatar/provider', route => {
        if (refused) return route.fulfill({ status: 502, json: { detail: { error: 'picture_unavailable', message: "Couldn't get the picture from your sign-in account. Nothing was changed." } } });
        Object.assign(me, { avatar_url: theirs, avatar_source: 'provider' });
        return route.fulfill({ json: { avatar_url: theirs } });
    });
    await page.reload();
    const account = page.getByTitle('Account', { exact: true });
    await expect(account).toBeVisible();
    await expect(account.locator('img')).toHaveCount(0);
    let loads = 0;
    page.on('load', () => { loads += 1; });
    Object.assign(me, { avatar_url: theirs, avatar_pending: false });      // the server has it now
    await expect(account.locator('img')).toBeVisible();
    expect(loads).toBe(0);

    await page.setViewportSize({ width: 360, height: 740 });
    await account.click();
    await page.getByRole('menuitem', { name: 'Profile' }).click();
    const picture = page.getByRole('region', { name: 'Picture' });
    const back = picture.getByRole('button', { name: 'Use my sign-in picture' });
    await expect(picture.locator('img')).toBeVisible();
    await expect(back).toHaveCount(0);
    await picture.getByRole('button', { name: 'Remove' }).click();
    await expect(picture.locator('img')).toHaveCount(0);
    await back.click();
    await expect(picture.getByRole('alert')).toContainText("Couldn't get the picture from your sign-in account");
    await expect(picture.locator('img')).toHaveCount(0);
    refused = false;
    await back.click();
    await expect(picture.locator('img')).toBeVisible();
    await expect(back).toHaveCount(0);
    await expect(picture.getByRole('alert')).toHaveCount(0);
});
