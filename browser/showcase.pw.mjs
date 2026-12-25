import { test, expect } from '@playwright/test';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildShowcase } from '../scripts/build_showcase.mjs';

test('standalone tour works below a project path without app or external requests', async ({ page }, testInfo) => {
    const site = testInfo.outputPath('public');
    buildShowcase(site);
    expect(() => buildShowcase(site)).toThrow(/EEXIST/);
    const files = readdirSync(site, { recursive: true })
        .filter(name => name !== 'appearance').map(name => name.replaceAll('\\', '/'));
    expect(files.sort()).toEqual([
        'appearance/SchibstedGrotesk-LICENSE.txt', 'appearance/SchibstedGrotesk.woff2',
        'appearance/looks.css', 'crossing.svg', 'favicon.svg', 'index.html', 'tour.css', 'tour.js',
    ]);
    const root = 'https://example.com/reader/';
    const unexpected = [];
    await page.route('**/*', route => {
        const url = route.request().url();
        const file = url.slice(root.length) || 'index.html';
        if (url.startsWith(root) && files.includes(file)) return route.fulfill({ path: join(site, file) });
        unexpected.push(url);
        return route.abort();
    });
    await page.setViewportSize({ width: 360, height: 800 });
    await page.goto(root);
    await page.getByRole('button', { name: /Harbor · README/ }).click();
    await expect(page.locator('blockquote')).toContainText('30 seconds');
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => Array.from(document.fonts).some(font =>
        font.family.includes('Schibsted') && font.status === 'loaded'))).toBe(true);
    expect(await page.evaluate(() => [...document.images].every(image => image.naturalWidth > 0))).toBe(true);
    expect(unexpected).toEqual([]);
});
