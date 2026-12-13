import { defineConfig } from '@playwright/test';

export default defineConfig({
    testDir: './browser',
    testMatch: '**/*.pw.mjs',
    workers: 1,
    use: {
        baseURL: 'http://127.0.0.1:4177',
        serviceWorkers: 'block',
        launchOptions: { executablePath: process.env.CHROME_BIN, args: ['--autoplay-policy=no-user-gesture-required'] },
    },
    webServer: {
        command: 'npm run dev -- --host 127.0.0.1 --port 4177 --strictPort',
        env: { NR_NO_WATCH: '1' },
        url: 'http://127.0.0.1:4177',
    },
});
