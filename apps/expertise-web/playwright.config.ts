import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Browser flows (e2e/), HOST ONLY, against a running expertise server (E2E_BASE_URL) in front of a private API door with the
 * fake AI engine. tools/stage/expertise-flows.sh starts both, seeds throw-away users (E2E_CREDS) and picks a collected VIN
 * (E2E_VIN). @playwright/test is pinned to 1.47.0, the version whose chromium (1134) the host already has; nothing here
 * downloads a browser.
 */
const pinned = process.env.PW_CHROMIUM
  ?? join(process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache', 'ms-playwright'), 'chromium-1134', 'chrome-linux', 'chrome');

export default defineConfig({
  testDir: 'e2e',
  timeout: 240_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/report.json' }]],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: process.env.E2E_BASE_URL ?? 'http://127.0.0.1:3108',
    trace: 'off',
    video: 'off',
    screenshot: 'only-on-failure',
    locale: 'ka-GE',
    launchOptions: existsSync(pinned) ? { executablePath: pinned } : {},
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', viewport: { width: 390, height: 844 } } }],
});
