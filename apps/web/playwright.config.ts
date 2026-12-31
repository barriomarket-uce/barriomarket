import { defineConfig } from '@playwright/test';

/** The one test with a real courier. Only one test at a time may ask for that courier, so it runs once, in one size. */
const LIVE = /live\.spec\.ts$/;

/** Kong of the web profile of Docker Compose: the image of production behind the routes of the cluster. */
const BASE_URL = process.env.WEB_URL ?? 'http://localhost:8088';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/stock.setup.ts',
  // The rate limit of Kong is per address, and every test comes from the same one
  workers: 2,
  timeout: 30_000,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: BASE_URL,
    browserName: 'chromium',
    locale: 'es-EC',
    // A trace would keep the tokens, but only the ones of the development issuer
    trace: 'retain-on-failure',
    // A name that is not localhost, so not a secure context (gateway.spec.ts). And no test reaches
    // OpenStreetMap: fixtures.ts answers for it, and without that its name leads nowhere
    launchOptions: { args: ['--host-resolver-rules=MAP barriomarket.test 127.0.0.1, MAP tile.openstreetmap.org ~NOTFOUND'] },
  },
  projects: [
    { name: 'mobile', testIgnore: LIVE, use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: 'desktop', testIgnore: LIVE, use: { viewport: { width: 1440, height: 900 } } },
    { name: 'live', testMatch: LIVE, use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
  ],
});
