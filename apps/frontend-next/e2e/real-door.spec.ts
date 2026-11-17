import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { hashOf, shot } from './helpers';

/**
 * The web foundation against the REAL stage door (Nest on :3101, started by tools/ci/P2.9.sh step 9):
 * it serves this build, the cookie session works with the real error codes, the role-gated menu
 * follows the real roles, and a deactivated account is signed out. Throw-away users (e2e/real-door/seed.cjs)
 * with random passwords; the credentials file is read here and never printed.
 *
 * Since the integration step the gateway (/api/m/**), the merged Python app and the workers are behind this door, so the Car page of the golden
 * Camry and the Market page are checked with real data (the test named "integrated door"); e2e/auth.spec.ts and e2e/shell.spec.ts still cover the
 * waiting and failure states with the captured answers on the stub door, which the real stack cannot be made to produce on demand.
 * Run only with E2E_REAL=1 (playwright.config.ts picks this file instead of the stub specs).
 */
type Cred = { email: string; password: string; role: string };
const creds: Record<'expert' | 'admin' | 'root', Cred> = JSON.parse(readFileSync(process.env.E2E_CREDS ?? '/nonexistent', 'utf8'));
const SEED = fileURLToPath(new URL('./real-door/seed.cjs', import.meta.url));
const COOKIE = 'vc_session_stage';
const GOLDEN_VIN = '4T1BF1FK2EU336816';

test.describe.configure({ mode: 'serial' });

async function signIn(page: Page, who: keyof typeof creds) {
  await page.getByLabel('Email').fill(creds[who].email);
  await page.getByLabel('Password').fill(creds[who].password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}
async function startSignedIn(page: Page, who: keyof typeof creds, hash = '#/car') {
  await page.goto('/' + hash);
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await signIn(page, who);
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
}
/** A menu destination, wherever the shell puts it (the header row, or the account menu when the row is full). */
const dest = (page: Page, hash: string) => page.locator(`a[href="${hash}"]`);

test('Nest at :3101 serves the build: index, config.js, the SPA fallback, the entry chunk; /api is not the SPA', async ({ request }) => {
  const idx = await request.get('/');
  expect(idx.status()).toBe(200);
  const html = await idx.text();
  expect(html).toContain('<div id="root">');
  expect(html).toContain('/config.js');
  expect(idx.headers()['cache-control'] ?? '').toMatch(/no-store|no-cache/);      // like nginx.conf: never pin a deploy
  const cfg = await request.get('/config.js');
  expect(cfg.status()).toBe(200);
  expect(await cfg.text()).toContain('__VIN_CONFIG__');
  expect(cfg.headers()['cache-control'] ?? '').toMatch(/no-store|no-cache/);
  const deep = await request.get('/some/deep/path');
  expect(deep.status()).toBe(200);
  expect(await deep.text()).toContain('<div id="root">');
  const entry = /src="\.?\/?(assets\/index-[^"]+\.js)"/.exec(html)?.[1];
  expect(entry, 'the entry chunk named in index.html').toBeTruthy();
  const js = await request.get('/' + entry);
  expect(js.status()).toBe(200);
  expect(js.headers()['content-type'] ?? '').toContain('javascript');
  const api = await request.get('/api/does-not-exist');
  expect(api.status()).not.toBe(200);
  expect(api.headers()['content-type'] ?? '').toContain('json');
  expect(await api.text()).not.toContain('<div id="root">');
});

test('a deep link asks for sign-in; a wrong password is the real 401 invalid_credentials', async ({ page }) => {
  await page.goto(`/#/car/vin/${GOLDEN_VIN}`);
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  expect(hashOf(page)).toBe(`#/car/vin/${GOLDEN_VIN}`);
  await page.getByLabel('Email').fill(creds.expert.email);
  await page.getByLabel('Password').fill('this-is-not-the-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('Wrong email or password.');
  await shot(page, 'real-login-wrong-password');
});

test('sign in lands on the same hash route; the cookie is HttpOnly and named for stage; a reload keeps the session and the route', async ({ page, context }) => {
  await page.goto(`/#/car/vin/${GOLDEN_VIN}`);
  await signIn(page, 'expert');
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  // the route, not its query: the car page adds ?r=<report id> when a report of this car exists
  expect(hashOf(page).split('?')[0]).toBe(`#/car/vin/${GOLDEN_VIN}`);
  const c = (await context.cookies()).find((x) => x.name === COOKIE);
  expect(c, `cookie ${COOKIE}`).toBeTruthy();
  expect(c!.httpOnly).toBe(true);
  expect(c!.sameSite).toBe('Lax');
  expect(c!.value).not.toBe('');
  expect(await page.evaluate(() => document.cookie)).not.toContain(COOKIE);         // script cannot read it
  expect(await page.evaluate(() => JSON.stringify({ ...localStorage, ...sessionStorage }).toLowerCase())).not.toContain('token');
  await shot(page, 'real-car-deeplink');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  expect(hashOf(page).split('?')[0]).toBe(`#/car/vin/${GOLDEN_VIN}`);
});

// The gateway, the merged Python app and the workers are now behind this door, so the data pages are checked with real data (before the
// integration step only the session was). The golden Camry goes gateway -> Python -> job queue -> estimate worker -> cache; the page follows a 202 by itself.
test('integrated door: the Car page shows the golden Camry and the Market page loads Lab data, with no failed /api/m call but the busy answers it retries', async ({ page }) => {
  test.skip(process.env.E2E_INTEGRATED !== '1', 'needs the whole stack behind the door (tools/ci/P2.2.sh sets E2E_INTEGRATED=1); P2.9\'s own run has only the first-half Nest');
  const seen: { path: string; status: number; at: number; ms: number }[] = [];
  const started = new Map<unknown, number>();
  const t00 = Date.now();
  page.on('request', (r) => { started.set(r, Date.now()); });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/m/') || u.pathname.startsWith('/api/jobs/')) {
      const t0 = started.get(r.request()) ?? Date.now();
      seen.push({ path: u.pathname, status: r.status(), at: t0 - t00, ms: Date.now() - t0 });
    }
  });
  await startSignedIn(page, 'expert', `#/car/vin/${GOLDEN_VIN}`);
  await expect(page.locator('main').first()).toContainText(/camry/i, { timeout: 90_000 });
  await shot(page, 'real-car-golden-camry');
  expect(seen.filter((e) => e.path === '/api/m/lab/vinprice').map((e) => e.status)).toContain(200);
  const before = seen.length;
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Market' }).first().click();
  await expect.poll(() => hashOf(page)).toBe('#/market');
  await expect.poll(() => seen.length - before, { timeout: 60_000 }).toBeGreaterThanOrEqual(2);       // the Market page asks the gateway for its own data
  await page.waitForLoadState('networkidle');
  await page.waitForTimeout(1500);
  await shot(page, 'real-market');
  console.log('   market page timeline (path status start-ms duration-ms): ' + seen.slice(before).map((e) => `${e.path.replace('/api/m/lab/', '')}:${e.status}@${e.at}+${e.ms}`).join(' '));
  // The Market page reads the market-wide forecast and its model card (/m/lab/forward, /m/models/forward). If the gateway is busy some calls answer
  // 429 concurrency_limited (error-and-states.md: "busy state, retry on its own"); the kit waits Retry-After and repeats the GET. That is the contract, not a
  // failure: what must hold is that nothing ELSE failed and that the page ends without a "Try again" state.
  const failed = seen.filter((e) => e.status >= 400 && e.status !== 429);
  expect(failed, `failed calls: ${JSON.stringify(failed)}`).toEqual([]);
  expect(seen.filter((e) => e.status === 429).length, 'busy answers while the page loaded').toBeLessThanOrEqual(12);
  const ok = seen.slice(before).filter((e) => e.status === 200).map((e) => e.path);
  expect(ok, 'the forecast and its model card').toEqual(expect.arrayContaining(['/api/m/lab/forward', '/api/m/models/forward']));
  await expect(page.getByRole('button', { name: /try again/i })).toHaveCount(0);
});

test('the menu follows the real roles: an expert has Dealers and a 403 page at #/admin; an admin has both', async ({ page }) => {
  await startSignedIn(page, 'expert', '#/market');
  await expect(dest(page, '#/dealers').first()).toBeVisible();
  await expect(dest(page, '#/admin')).toHaveCount(0);
  await page.goto('/#/admin');
  await expect(page.getByRole('heading', { name: 'Not available for your role', level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();            // still signed in
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();

  await startSignedIn(page, 'admin', '#/market');
  const menuOpen = (await dest(page, '#/admin').count()) === 0;
  if (menuOpen) await page.getByRole('button', { name: 'Account' }).click();
  await expect(dest(page, '#/admin').first()).toBeVisible();
  await shot(page, 'real-header-admin');
  if (!menuOpen) await page.getByRole('button', { name: 'Account' }).click();
  await expect(page.getByRole('group', { name: 'Account' })).toContainText('Administrator');
});

test('sign out clears the real cookie; a state-changing call without the CSRF header is refused, with it is allowed', async ({ page, context }) => {
  await startSignedIn(page, 'admin', '#/car');
  const refused = await page.request.post('/api/auth/logout', { data: {} });          // the cookie is there, the header is not
  expect(refused.status()).toBe(403);
  expect((await refused.json()).code).toBe('csrf_required');
  await page.getByRole('button', { name: 'Account' }).click();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await expect(page.getByText('You have been signed out.')).toBeVisible();
  expect(hashOf(page)).toBe('#/home');                                                // HOME_AFTER_SIGN_OUT (auth/AuthProvider.tsx)
  const left = (await context.cookies()).find((x) => x.name === COOKIE);
  expect(left?.value ?? '').toBe('');
  const me = await page.request.get('/api/auth/me');
  expect(me.status()).toBe(401);
});

test('a deactivated account is refused within the server\'s 10 s re-check, and the person is told why, at the same hash route', async ({ page }) => {
  await startSignedIn(page, 'expert', '#/market');
  execFileSync('node', [SEED, 'disable', creds.expert.email], { env: process.env, stdio: 'pipe' });
  const started = Date.now();
  // the check is the session probe a reload makes (a 401 of /api/m/** mid-session is covered on the stub door)
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible({ timeout: 2500 });
  }).toPass({ timeout: 25_000, intervals: [500] });
  console.log(`   deactivated account refused after ${Math.round((Date.now() - started) / 1000)} s`);
  await expect(page.getByText('This account is no longer active.')).toBeVisible();
  expect(hashOf(page)).toBe('#/market');
  await shot(page, 'real-login-account-disabled');
  execFileSync('node', [SEED, 'enable', creds.expert.email], { env: process.env, stdio: 'pipe' });
});

test('the sixth wrong password in a minute is throttled, with the server\'s number of seconds (run last: it locks this address for the minute)', async ({ page }) => {
  await page.goto('/#/car');
  for (let i = 0; i < 6; i++) {
    await page.getByLabel('Email').fill('p29-nobody@p29-e2e.invalid');
    await page.getByLabel('Password').fill('wrong-' + i);
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('alert')).toBeVisible();
    if (await page.getByRole('button', { name: 'Sign in', exact: true }).isDisabled()) break;
  }
  await expect(page.getByRole('alert')).toContainText(/Too many attempts\. Try again in \d+ s/);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await shot(page, 'real-login-throttled');
});
