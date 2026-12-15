import { defineConfig } from '@playwright/test';

// Browser smoke tests: play the built game for real, on a phone-sized screen
// and a laptop-sized one. Run with `npm run e2e` from the repo root.
//
// The game is served by the real game server (built by `npm run build`), so
// the online tests play through it too. It deals a little faster than normal.
export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  fullyParallel: true,
  reporter: process.env.CI ? 'github' : 'list',
  use: { baseURL: 'http://127.0.0.1:4174/', trace: 'off' },
  webServer: {
    command: 'node ../server/dist/server.mjs',
    env: { PORT: '4174', HOST: '127.0.0.1', PACE: '0.4' },
    url: 'http://127.0.0.1:4174/healthz',
    reuseExistingServer: !process.env.CI,
  },
  projects: [
    { name: 'phone', use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
  ],
});
