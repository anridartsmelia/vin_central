import { expect, test } from '@playwright/test';
import { GOLDEN_VIN } from './users.mjs';
import { hashOf, log, reset, shot, signIn, startSignedIn } from './helpers';

/**
 * The session flow against the contract (docs/contracts/identity-assertion.md section 1,
 * error-and-states.md section 4), served by e2e/stub-server.mjs:
 * sign-in, sign-out, a 401 in the middle of a session returning to the same hash route, a deep
 * link surviving a reload, the throttle, a disabled account, and that no token is ever stored or sent.
 */
test.beforeEach(async ({ request }) => { await reset(request); });

test('a deep link asks for sign-in, lands on the same page after it, and survives a reload', async ({ page, request }) => {
  await page.goto(`/#/car/vin/${GOLDEN_VIN}`);
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  expect(hashOf(page)).toBe(`#/car/vin/${GOLDEN_VIN}`);          // the sign-in page is not a route
  await shot(page, 'login-en');
  await signIn(page, 'expert');
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  expect(hashOf(page)).toBe(`#/car/vin/${GOLDEN_VIN}`);          // return-to is the URL itself
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toHaveCount(0);
  // the Car page asked the gateway for this very VIN, with the cookie
  await expect.poll(async () => (await log(request)).some((e) => e.path === '/api/m/lab/vinprice' && e.query.includes(GOLDEN_VIN))).toBe(true);
  await expect(page.locator('main').first()).toContainText(/camry/i, { timeout: 20_000 });
  await shot(page, 'car-vin-deeplink-desktop');

  await page.reload();                                           // deep link reload on #/car/vin/<VIN>
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  expect(hashOf(page)).toBe(`#/car/vin/${GOLDEN_VIN}`);
  await expect(page.locator('main').first()).toContainText(/camry/i, { timeout: 20_000 });
});

test('a wrong password is "Wrong email or password." and the form is still there', async ({ page }) => {
  await page.goto('/#/car');
  await signIn(page, 'expert', 'not-the-password');
  await expect(page.getByRole('alert')).toContainText('Wrong email or password.');
  await expect(page.getByLabel('Password')).toHaveValue('');
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
});

test('the sixth try inside a minute is throttled, with the number of seconds, and the button waits', async ({ page }) => {
  await page.goto('/#/car');
  for (let i = 0; i < 6; i++) {
    await signIn(page, 'expert', 'wrong-' + i);
    await expect(page.getByRole('alert')).toBeVisible();
  }
  await expect(page.getByRole('alert')).toContainText(/Too many attempts\. Try again in \d+ s/);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeDisabled();
  await shot(page, 'login-throttled');
});

test('sign out clears the session, says so, and returns to the start page', async ({ page, request, context }) => {
  await startSignedIn(page, 'expert', '#/market');
  expect((await context.cookies()).some((c) => c.name === 'vc_session_stage' && c.httpOnly)).toBe(true);
  await page.getByRole('button', { name: 'Account' }).click();
  await shot(page, 'account-menu-expert');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await expect(page.getByText('You have been signed out.')).toBeVisible();
  expect(hashOf(page)).toBe('#/car');                            // the next person does not land on the last page
  expect((await context.cookies()).some((c) => c.name === 'vc_session_stage' && c.value)).toBe(false);
  const out = (await log(request)).find((e) => e.path === '/api/auth/logout');
  expect(out?.method).toBe('POST');
  expect(out?.csrf).toBe('1');
  expect(out?.status).toBe(200);
  // and the session really is gone on the server
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
});

test('a 401 in the middle of a session shows the sign-in page, and signing in returns to the same hash route', async ({ page, request }) => {
  await startSignedIn(page, 'expert', '#/market');
  await page.waitForLoadState('networkidle');                              // the page's own requests are done: the 401 below is caused by the click
  await request.post('/__stub/expire');
  await page.getByRole('link', { name: 'Signals' }).first().click();      // the next request answers 401 session_expired
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await expect(page.getByText('Your session has expired. Sign in again.')).toBeVisible();
  expect(hashOf(page)).toBe('#/signals');
  await shot(page, 'login-session-expired');
  await signIn(page, 'expert');
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
  expect(hashOf(page)).toBe('#/signals');
  await expect(page.getByRole('link', { name: 'Signals' }).first()).toHaveAttribute('aria-current', 'page');
});

test('a reload with an expired or deactivated session says why; with no cookie at all it is just the form', async ({ page, request }) => {
  await startSignedIn(page, 'expert', '#/market');
  await page.waitForLoadState('networkidle');
  await request.post('/__stub/expire');
  await page.reload();
  await expect(page.getByText('Your session has expired. Sign in again.')).toBeVisible();
  expect(hashOf(page)).toBe('#/market');
  await reset(request);
  await page.context().clearCookies();
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await expect(page.getByText('Your session has expired. Sign in again.')).toHaveCount(0);
  await expect(page.getByText('This account is no longer active.')).toHaveCount(0);
});

test('a deactivated account is signed out at its next request, with its own sentence', async ({ page, request }) => {
  await startSignedIn(page, 'expert', '#/market');
  await page.waitForLoadState('networkidle');
  await request.post('/__stub/disable', { data: { email: 'expert@stub.test' } });
  await page.getByRole('link', { name: 'Signals' }).first().click();
  await expect(page.getByText('This account is no longer active.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
});

test('no token is ever stored or sent: the session is the cookie', async ({ page, request }) => {
  await startSignedIn(page, 'admin', '#/market');
  await page.getByRole('link', { name: 'Signals' }).first().click();
  const stored = await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }));
  expect(stored).not.toContain('stub-not-used-by-the-web-app');   // the accessToken the login body carries
  expect(stored.toLowerCase()).not.toContain('token');
  const entries = await log(request);
  expect(entries.length).toBeGreaterThan(3);
  expect(entries.filter((e) => e.authorization)).toEqual([]);      // never an Authorization header
  const writes = entries.filter((e) => e.method !== 'GET' && e.path !== '/api/auth/login');
  expect(writes.every((e) => e.csrf === '1')).toBe(true);           // CSRF header on every state-changing call
  expect(entries.filter((e) => e.path !== '/api/auth/login' && e.path !== '/api/auth/me').every((e) => e.cookie)).toBe(true);
});

test('the old keys of the two apps are moved to vp.*, and the old JWT is deleted before anything reads storage', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('demandlab.lang', 'ka');
    localStorage.setItem('demandlab.theme', 'dark');
    localStorage.setItem('vc.token', 'aaa.bbb.ccc');
    localStorage.setItem('vc.layout', 'grid');
  });
  await page.goto('/#/car');
  await expect(page.getByRole('heading', { name: 'შესვლა', level: 1 })).toBeVisible();   // the stored language was used
  const keys = await page.evaluate(() => Object.keys(localStorage).sort());
  expect(keys).toEqual(['vp.lang', 'vp.theme', 'vp.vehicles.layout']);
  expect(await page.evaluate(() => localStorage.getItem('vp.lang'))).toBe('ka');
  expect(await page.evaluate(() => document.documentElement.lang)).toBe('ka');
  expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe('dark');
});

test('storage that throws does not stop the app', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get() { throw new Error('SecurityError'); } });
  });
  await page.goto('/#/car');
  await expect(page.getByRole('heading', { name: 'Sign in', level: 1 })).toBeVisible();
  await signIn(page, 'expert');
  await expect(page.getByRole('button', { name: 'Account' })).toBeVisible();
});
