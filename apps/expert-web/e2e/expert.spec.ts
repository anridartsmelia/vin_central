import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Every flow of the redesigned app (/v2/) in a real browser, against the real API (fake AI engine, no paid key).
 *   E2E_BASE_URL  the expertise server     E2E_CREDS  throw-away users (seed.cjs)     E2E_VIN  a VIN whose sources are all collected
 * Runs in order: the check started in one test is the one the next tests open.
 */
const creds = JSON.parse(readFileSync(process.env.E2E_CREDS ?? '', 'utf8')) as Record<string, { email: string; password: string }>;
const user = creds.expert;
const VIN = process.env.E2E_VIN ?? '';

test.describe.configure({ mode: 'serial' });

// What the page did, in the log: script errors, console errors other than signed-out 401s, and every API answer.
test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error' && !/401/.test(m.text())) console.log(`[console] ${m.text()}`); });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) console.log(`[api] ${r.request().method()} ${u.pathname} ${r.status()}`);
  });
});

async function signIn(page: Page, next = '/v2/') {
  await page.goto(next);
  await expect(page).toHaveURL(/\/v2\/login/);
  await page.getByLabel('ელფოსტა').fill(user.email);
  await page.getByLabel('პაროლი').fill(user.password);
  await page.getByRole('button', { name: 'შესვლა' }).click();
}

async function noSideScroll(page: Page) {
  const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(over).toBeLessThanOrEqual(0);
}

/** E2E_SHOTS=<dir>: full-page screenshots for a visual review, in light and (with dark) also in dark. Nothing when unset. */
async function shot(page: Page, name: string, dark = false) {
  const dir = process.env.E2E_SHOTS;
  if (!dir) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/${name}-light.png`, fullPage: true });
  if (!dark) return;
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${dir}/${name}-dark.png`, fullPage: true });
  await page.emulateMedia({ colorScheme: 'light' });
}

async function untilFinal(page: Page) {
  await expect(page.locator('.b-vs .st')).toHaveAttribute('data-final', 'true', { timeout: 200_000 });
  await expect(page.locator('[data-answer="guarantee"] b')).toHaveText(/გაიცემა/);
}

let checkUrl = '';

test('signed out: pages lead to sign-in; a wrong password says so in Georgian', async ({ page }) => {
  expect(VIN, 'E2E_VIN must be set').toMatch(/^[A-Z0-9]{17}$/);
  await page.goto('/v2/history');
  await expect(page).toHaveURL(/\/v2\/login\?next=%2Fv2%2Fhistory/);
  await page.getByLabel('ელფოსტა').fill(user.email);
  await page.getByLabel('პაროლი').fill('not-the-password');
  await page.getByRole('button', { name: 'შესვლა' }).click();
  await expect(page.getByRole('alert')).toHaveText('ელფოსტა ან პაროლი არასწორია.');
  await shot(page, 'v2-1-signin', true);
});

test('start: the VIN rule (17, no I/O/Q) is checked before anything is asked', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'შეიყვანეთ VIN კოდი' })).toBeVisible();
  await shot(page, 'v2-2-start', true);
  const field = page.locator('.a-vin .vin-in');
  await field.fill(VIN.slice(0, 14));
  await expect(page.locator('.a-vin .cnt')).toHaveText('14/17');
  await page.getByRole('button', { name: 'შემოწმება' }).click();
  await expect(page.locator('.a-hint .er')).toHaveText('VIN კოდი 17 სიმბოლოა — შეყვანილია 14');
  await expect(page).toHaveURL(/\/v2\/$/);
});

test('a search starts on its own at 17 characters, collects, answers, and finishes with the photos', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.locator('.a-vin .vin-in').fill(VIN.toLowerCase());
  await expect(page).toHaveURL(/\/v2\/c\/\d+$/, { timeout: 15_000 });
  checkUrl = new URL(page.url()).pathname;
  await untilFinal(page);
  await shot(page, 'v2-3-report-checks', true);

  // the head: the car, the VIN with a copy button; every source has the car, so there is nothing to check again
  await expect(page.locator('.a-rh .mono')).toHaveText(VIN);
  await expect(page.getByRole('button', { name: 'თავიდან შემოწმება' })).toHaveCount(0);

  // checks: five, each naming its sources; five doll signs, one of them unknown (the fake engine says so)
  await expect(page.locator('[data-check]')).toHaveCount(5);
  await expect(page.locator('[data-check="MILEAGE"] .srcs')).toContainText('CarFax');
  await expect(page.locator('[data-signal]')).toHaveCount(5);
  await expect(page.locator('[data-signal="INSURER_THEN_DEALER"]')).toHaveAttribute('data-state', 'unknown');

  // photos: every photo is a tile; damage boxes are drawn on the photos the AI marked
  await page.getByRole('tab', { name: /ფოტოები/ }).click();
  const tiles = page.locator('[data-photo]');
  await shot(page, 'v2-4-report-photos');
  if ((await tiles.count()) > 0) {
    await expect(page.locator('.a-pt .mkx').first()).toBeVisible();
    await expect(page.locator('[data-finding]').first()).toContainText('ფოტო 1');
  } else {
    await expect(page.getByText('ამ ლოტს ფოტო არ აქვს')).toBeVisible();
  }

  // data: every fact says whether the sources agree
  await page.getByRole('tab', { name: /მონაცემები/ }).click();
  const facts = page.locator('[data-fact]');
  expect(await facts.count()).toBeGreaterThan(3);
  await expect(page.locator('[data-fact] .ag').first()).toHaveText(/ემთხვევა|ერთი წყარო|არ ემთხვევა/);
  await shot(page, 'v2-5-report-data', true);

  // history: the CarFax timeline and when each source was checked
  await page.getByRole('tab', { name: /ისტორია/ }).click();
  await expect(page.locator('.a-tl > div')).toHaveCount(3);
  await expect(page.locator('.a-sr > div')).toHaveCount(4);
  await expect(page.locator('.a-sr [data-state="received"]')).toHaveCount(4);
  await shot(page, 'v2-6-report-history');
  await noSideScroll(page);
});

test('the same VIN again opens the same check: no second purchase without asking', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.locator('.a-vin .vin-in').fill(VIN);
  await expect(page).toHaveURL(new RegExp(`${checkUrl}$`), { timeout: 15_000 });
  await expect(page.locator('.a-meta .known')).toContainText('შემოწმებულია');
});

test('the rail shows the VIN once, on the open check', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, checkUrl);
  await untilFinal(page);
  const rows = page.locator('.rail .l-row', { hasText: VIN });
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveClass(/on/);
});

test('history: a table on a computer, with the answers, a search and its empty state', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, '/v2/history');
  const row = page.locator(`.h-tr:has([data-vin="${VIN}"])`);
  await expect(row).toBeVisible();
  await expect(row).toContainText('გაიცემა');
  await shot(page, 'v2-7-history', true);
  await page.getByLabel('ძებნა VIN-ით, მარკით ან მოდელით').fill('zzzz-no-such-car');
  await expect(page.getByText('ვერაფერი მოიძებნა')).toBeVisible();
  await page.getByRole('button', { name: 'ძებნის გასუფთავება' }).first().click();
  await expect(row).toBeVisible();
  await row.click();
  await expect(page).toHaveURL(new RegExp(`${checkUrl}$`));
  await noSideScroll(page);
});

test('phone: the start lists recent searches; the report keeps its tabs; nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'შეიყვანეთ VIN კოდი' })).toBeVisible();
  await expect(page.locator('.l-row', { hasText: VIN })).toBeVisible();
  await noSideScroll(page);
  await page.locator('.l-row', { hasText: VIN }).first().click();
  await expect(page.locator('[role="tab"]')).toHaveCount(4);
  await shot(page, 'v2-8-report-phone', true);
  await noSideScroll(page);
});

// ---- the three endings of a source, rendered from stubbed checks (a real "car not found" needs a real AutoHelperBot search)

const STUB = 987650;
const AT = '2026-12-01T09:30:00Z';
type St = 'received' | 'empty' | 'failed' | 'waiting';
const src = (key: string, state: St, reason: string | null = null) => ({
  key, state, facts: [], detail: state === 'failed' ? 'x' : null, at: state === 'waiting' ? null : AT,
  check: state === 'failed' ? 'failed' : state === 'waiting' ? 'waiting' : 'ok',
  car: state === 'received' ? 'found' : state === 'empty' ? 'not_found' : null, reason, asked: true,
});
const KEYS = ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot'];
const run = (id: number, sources: { key: string; check: string; car: string | null; reason: string | null }[], o: Record<string, unknown> = {}) =>
  ({ id, at: AT, by: 'expert@example.com', status: 'error', errorCode: 'not_found', sources: sources.map((s) => ({ ...s, asked: true })), answer: 'none', ...o });
function stub(o: Record<string, unknown>) {
  return {
    id: STUB, vin: 'ZZTESTNOTFOUND001', status: 'error',
    vehicle: { title: null, body: null, displacement: null, transmission: null },
    sources: KEYS.map((k) => src(k, 'empty')), answer: null, photos: { urls: [], state: 'none', note: null }, damage: null,
    feedback: { allowed: false, sent: false, wrong: [] },
    error: 'ამ VIN კოდით მანქანა ვერ მოიძებნა: ოთხივე წყარო შემოწმდა და არცერთს არ აქვს ჩანაწერი.', errorCode: 'not_found',
    createdAt: AT, firstAnswerAt: null, finishedAt: AT, facts: [], timeline: null, thumb: null, missingSources: [],
    canRecheck: true, previousId: null, answerFrom: null,
    runs: [
      run(STUB, KEYS.map((key) => ({ key, check: 'ok', car: 'not_found', reason: null }))),
      run(STUB - 1, KEYS.map((key) => ({ key, check: key === 'autohelperbot' ? 'failed' : 'ok', car: key === 'autohelperbot' ? null : 'not_found', reason: key === 'autohelperbot' ? 'worker_offline' : null })), { errorCode: 'sources_failed' }),
    ],
    ...o,
  };
}

test('outcomes: "car not found" is an answer with check again; a source that could not be checked says why; the run history lists each check', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'შეიყვანეთ VIN კოდი' })).toBeVisible();
  const notFound = stub({});
  const failed = stub({
    id: STUB + 1, errorCode: 'sources_failed', error: 'შემოწმება ვერ დასრულდა: ზოგი წყარო ვერ შემოწმდა, დანარჩენებში მანქანა ვერ მოიძებნა. სცადეთ თავიდან.',
    sources: KEYS.map((k) => (k === 'autohelperbot' ? src(k, 'failed', 'worker_offline') : src(k, 'empty'))),
  });
  const again = stub({ id: STUB + 2, status: 'collecting', error: null, errorCode: null, canRecheck: false, previousId: STUB, finishedAt: null, sources: KEYS.map((k) => src(k, 'waiting')) });
  let rechecked = 0;
  await page.route(/\/api\/expertise\/checks\/98765\d(\/recheck)?$/, async (route) => {
    const m = /checks\/(\d+)(\/recheck)?$/.exec(new URL(route.request().url()).pathname)!;
    if (m[2]) { rechecked++; return route.fulfill({ json: again }); }
    const id = Number(m[1]);
    return route.fulfill({ json: id === STUB ? notFound : id === STUB + 1 ? failed : again });
  });

  await page.goto(`/v2/c/${STUB}`);
  await expect(page.locator('[data-outcome="not_found"]')).toBeVisible();
  await expect(page.getByText('ამ VIN კოდით მანქანა ვერ მოიძებნა', { exact: true })).toBeVisible();
  await expect(page.locator('.a-sr [data-state="empty"]')).toHaveCount(4);
  await expect(page.locator('.a-sr').getByText('მანქანა ვერ მოიძებნა')).toHaveCount(3);
  await expect(page.locator('.a-sr [data-source="nhtsa"]')).toContainText('VIN ვერ გაიშიფრა');
  await expect(page.locator('.a-runs .run')).toHaveCount(2);
  await expect(page.locator('.a-runs [data-run-state="warn"]')).toHaveCount(1);
  await shot(page, 'v2-9-not-found', true);
  await noSideScroll(page);

  await page.goto(`/v2/c/${STUB + 1}`);
  const ahb = page.locator('.a-sr [data-source="autohelperbot"]');
  await expect(ahb).toHaveAttribute('data-reason', 'worker_offline');
  await expect(ahb).toContainText('სკრეიპერი იმ დროს ჩართული არ იყო');
  await expect(ahb).toContainText('ვერ შემოწმდა');
  await expect(page.locator('.a-sr [data-source="carfax"]')).toContainText('მანქანა ვერ მოიძებნა');
  await shot(page, 'v2-10-could-not-check', true);

  await page.goto(`/v2/c/${STUB}`);
  await page.getByRole('button', { name: 'თავიდან შემოწმება' }).first().click();
  await expect(page).toHaveURL(new RegExp(`/v2/c/${STUB + 2}$`));
  expect(rechecked).toBe(1);
});

test('sign out ends the session', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page);
  await page.getByRole('button', { name: 'გასვლა' }).click();
  await expect(page).toHaveURL(/\/v2\/login/);
  await page.goto('/v2/');
  await expect(page).toHaveURL(/\/v2\/login/);
});
