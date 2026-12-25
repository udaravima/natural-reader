// Package only the public tour. No app build, runtime config or deployment credentials.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../public/', import.meta.url));
const files = [
    'favicon.svg',
    'appearance/looks.css',
    'appearance/SchibstedGrotesk.woff2',
    'appearance/SchibstedGrotesk-LICENSE.txt',
];

export function buildShowcase(destination) {
    // Require a fresh directory so old files cannot slip into the upload.
    mkdirSync(destination);
    mkdirSync(join(destination, 'appearance'));
    for (const file of files) copyFileSync(join(source, file), join(destination, file));
    for (const file of ['tour.css', 'tour.js', 'crossing.svg']) {
        copyFileSync(join(source, 'showcase', file), join(destination, file));
    }
    const html = readFileSync(join(source, 'showcase/index.html'), 'utf8')
        .replaceAll('"../favicon.svg"', '"./favicon.svg"')
        .replaceAll('"../appearance/looks.css"', '"./appearance/looks.css"');
    writeFileSync(join(destination, 'index.html'), html);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    buildShowcase(process.argv[2] || 'showcase-site');
}
