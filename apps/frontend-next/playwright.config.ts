import { defineConfig } from '@playwright/test';
import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

/**
 * Browser tests (e2e/), HOST ONLY. @playwright/test is pinned to 1.47.0 because that is the
 * version whose browser the host already has: chromium-1134 in ~/.cache/ms-playwright, with its
 * system libraries in ~/envs/chromelibs (put on LD_LIBRARY_PATH by tools/ci/P2.9.sh), because
 * there is no sudo to install them. Nothing here downloads a browser.
 *
 * The tests run against stage's web port or, by default, against e2e/stub-server.mjs (started
 * by this config) which serves dist/ and implements the session and gateway contract. Set
 * E2E_BASE_URL to aim them elsewhere (then no stub is started).
 *
 *   PW_CHROMIUM=/path/to/chrome   override the browser binary (default: chromium-1134 under ~/.cache/ms-playwright)
 *   STUB_PORT=3191                the stub's port (loopback only; not a live or stage port)
 */
const stubPort = Number(process.env.STUB_PORT ?? 3191);
const external = process.env.E2E_BASE_URL;
// E2E_REAL=1 (with E2E_BASE_URL and E2E_CREDS): only e2e/real-browse.spec.ts and e2e/real-door.spec.ts, against a real door.
// Otherwise: the specs that need the stub door's control endpoints.
const real = process.env.E2E_REAL === '1';
const pinned = process.env.PW_CHROMIUM
  ?? join(process.env.PLAYWRIGHT_BROWSERS_PATH ?? join(homedir(), '.cache', 'ms-playwright'), 'chromium-1134', 'chrome-linux', 'chrome');

export default defineConfig({
  testDir: 'e2e',
  testMatch: real ? /real-(browse|door)\.spec\.ts$/ : /(auth|shell)\.spec\.ts$/,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list'], ['json', { outputFile: 'test-results/report.json' }]],
  outputDir: 'test-results/artifacts',
  use: {
    baseURL: external ?? `http://127.0.0.1:${stubPort}`,
    trace: 'off',
    video: 'off',
    launchOptions: existsSync(pinned) ? { executablePath: pinned } : {},
  },
  webServer: external ? undefined : {
    command: 'node e2e/stub-server.mjs',
    url: `http://127.0.0.1:${stubPort}/__stub/log`,
    reuseExistingServer: false,
    timeout: 20_000,
    env: { STUB_PORT: String(stubPort) },
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium', viewport: { width: 1280, height: 900 } } }],
});
