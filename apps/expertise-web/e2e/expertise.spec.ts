import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';

/**
 * Every flow of the expertise app in a real browser, against the real API (fake AI engine, no paid key).
 *   E2E_BASE_URL  the expertise server     E2E_CREDS  throw-away users (seed.cjs)     E2E_VIN  a VIN whose sources are all collected
 * Runs in order: the check started in one test is the one the next tests open.
 */
const creds = JSON.parse(readFileSync(process.env.E2E_CREDS ?? '', 'utf8')) as Record<string, { email: string; password: string }>;
const user = creds.expert;
const VIN = process.env.E2E_VIN ?? '';

test.describe.configure({ mode: 'serial' });

// What the page did, in the log: script errors, console errors, and every API answer (path and status, never a body).
test.beforeEach(async ({ page }) => {
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') console.log(`[console] ${m.text()}`); });
  page.on('response', (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith('/api/')) console.log(`[api] ${r.request().method()} ${u.pathname} ${r.status()}`);
  });
});

async function signIn(page: Page, next = '/') {
  await page.goto(next);
  await expect(page).toHaveURL(/\/login/);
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

let checkUrl = '';

test('signed out: every page leads to sign-in; a wrong password says so in Georgian', async ({ page }) => {
  expect(VIN, 'E2E_VIN must be set').toMatch(/^[A-Z0-9]{6,17}$/);
  await page.goto('/history');
  await expect(page).toHaveURL(/\/login\?next=%2Fhistory/);
  await expect(page.getByRole('heading', { name: 'შესვლა' })).toBeVisible();
  await page.getByLabel('ელფოსტა').fill(user.email);
  await page.getByLabel('პაროლი').fill('not-the-password');
  await page.getByRole('button', { name: 'შესვლა' }).click();
  await expect(page.getByRole('alert')).toHaveText('ელფოსტა ან პაროლი არასწორია.');
  await noSideScroll(page);
  await shot(page, 'v1-1-signin', true);
});

test('sign in, start page, a VIN that is not one', async ({ page }) => {
  await signIn(page);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByRole('heading', { name: 'შეიყვანეთ VIN კოდი' })).toBeVisible();
  await shot(page, 'v1-2-start', true);
  await page.getByLabel(/VIN კოდი/).fill('12-34');
  await page.getByRole('button', { name: 'შემოწმება' }).click();
  await expect(page.getByRole('alert')).toContainText('6-17');
  await noSideScroll(page);
});

test('a search collects, answers first, then finishes with the photos; every damage shows its photo', async ({ page }) => {
  await signIn(page);
  await page.getByLabel(/VIN კოდი/).fill(VIN.toLowerCase());
  await page.getByRole('button', { name: 'შემოწმება' }).click();
  await expect(page).toHaveURL(/\/c\/\d+$/);
  checkUrl = new URL(page.url()).pathname;

  // the four sources, in order, each in a known state
  const sources = page.locator('article.source');
  await expect(sources).toHaveCount(4);
  await expect(sources.nth(0)).toHaveAttribute('data-source', 'nhtsa');
  await expect(sources.nth(3)).toHaveAttribute('data-source', 'autohelperbot');

  // the first answer (or the final one, if the photos were quick): guarantee and doll as yes/no tiles
  await expect(page.locator('[data-answer="guarantee"]')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('[data-answer="guarantee"] .v')).toHaveText('გაიცემა');
  await expect(page.locator('[data-check]')).toHaveCount(5);
  await expect(page.locator('[data-signal]')).toHaveCount(5);

  // the final answer
  await expect(page.getByText('საბოლოო', { exact: true })).toBeVisible({ timeout: 200_000 });
  await shot(page, 'v1-3-report-phone', true);
  await expect(page.locator('[data-signal="LOOKS_RESTORED"]')).not.toHaveAttribute('data-state', 'checking');
  const kukla = await page.locator('[data-answer="kukla"] .v').textContent();
  expect(['არა', 'საეჭვოა']).toContain(kukla);

  const findings = page.locator('[data-finding]');
  if ((await findings.count()) > 0) {
    await expect(findings.first().locator('.tagp')).toHaveText(/^ფოტო \d+$/);
    await expect(page.getByRole('heading', { name: 'ყველა ფოტო' })).toBeVisible();
  } else {
    await expect(page.getByRole('heading', { name: 'დაზიანებები ფოტოებიდან' })).toBeVisible();
  }
  await noSideScroll(page);
});

test('the same VIN again opens the same check: a VIN is bought once', async ({ page }) => {
  await signIn(page);
  await page.getByLabel(/VIN კოდი/).fill(VIN);
  await page.getByRole('button', { name: 'შემოწმება' }).click();
  await expect(page).toHaveURL(new RegExp(`${checkUrl}$`));
});

test('feedback is opened on request; only what is ticked is wrong, a comment is optional, and it can be changed', async ({ page }) => {
  await signIn(page, checkUrl);
  await expect(page).toHaveURL(new RegExp(`${checkUrl}$`));
  await page.getByRole('button', { name: 'შეცდომის მონიშვნა' }).click();
  await expect(page.getByRole('heading', { name: 'რა არის არასწორი?' })).toBeVisible();
  await expect(page.locator('textarea')).toHaveCount(0);
  const kukla = page.locator('[data-item="kukla"]');
  await kukla.getByLabel('ეს არასწორია').check();
  await shot(page, 'v1-4-feedback');
  await kukla.locator('textarea').fill('ფოტოზე შეკეთება არ ჩანს.');
  await page.getByRole('button', { name: 'გაგზავნა' }).click();
  await expect(page.getByRole('status')).toHaveText('მადლობა! უკუკავშირი გაიგზავნა.');

  await page.getByRole('button', { name: 'შეცვლა' }).click();
  await expect(kukla.getByLabel('ეს არასწორია')).toBeChecked();
  await expect(kukla.locator('textarea')).toHaveValue('ფოტოზე შეკეთება არ ჩანს.');
  await expect(page.locator('[data-item="guarantee"]').getByLabel('ეს არასწორია')).not.toBeChecked();
  await page.getByRole('button', { name: 'გაუქმება' }).click();
  await expect(page.getByRole('heading', { name: 'პასუხი', exact: true })).toBeVisible();
});

test('history lists the search with its answer, filters, and opens it', async ({ page }) => {
  await signIn(page);
  await page.getByRole('link', { name: 'ისტორია' }).click();
  await expect(page).toHaveURL(/\/history$/);
  const row = page.locator(`[data-vin="${VIN}"]`);
  await expect(row).toBeVisible();
  await expect(row).toContainText('გარანტია: გაიცემა');
  await expect(row).toContainText('უკუკავშირი გაგზავნილია');
  await shot(page, 'v1-6-history');
  await page.getByLabel('მოძებნეთ VIN კოდით ან მოდელით').fill(VIN.slice(-6).toLowerCase());
  await expect(row).toBeVisible();
  await page.getByLabel('მოძებნეთ VIN კოდით ან მოდელით').fill('zzzz-no-such-car');
  await expect(page.getByText('ასეთი მანქანა ისტორიაში არ არის.')).toBeVisible();
  await page.getByLabel('მოძებნეთ VIN კოდით ან მოდელით').fill('');
  await row.click();
  await expect(page).toHaveURL(new RegExp(`${checkUrl}$`));
});

test('desktop width: the same pages, side by side where it helps, no sideways scroll', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await signIn(page, checkUrl);
  await expect(page.locator('[data-answer="guarantee"]')).toBeVisible();
  const [g, k] = await Promise.all([
    page.locator('[data-answer="guarantee"]').boundingBox(),
    page.locator('[data-answer="kukla"]').boundingBox(),
  ]);
  expect(g && k && Math.abs(g.y - k.y) < 2).toBe(true);
  await shot(page, 'v1-5-report-desktop', true);
  await noSideScroll(page);
  await page.goto('/history');
  await noSideScroll(page);
});

// ---- the three endings of a source, rendered from stubbed checks (a real "car not found" needs a real AutoHelperBot search)

const STUB = 987650;
const AT = '2026-12-01T09:30:00Z';
const KEYS = ['nhtsa', 'apiauctions', 'carfax', 'autohelperbot'];
const src = (key: string, state: 'received' | 'empty' | 'failed' | 'waiting', reason: string | null = null) => ({
  key, state, facts: [], detail: state === 'failed' ? 'x' : null,
  check: state === 'failed' ? 'failed' : state === 'waiting' ? 'waiting' : 'ok',
  car: state === 'received' ? 'found' : state === 'empty' ? 'not_found' : null, reason, asked: true,
});
const runRow = (id: number, failedKey: string | null, errorCode: string) => ({
  id, at: AT, by: 'expert@example.com', status: 'error', errorCode, answer: 'none',
  sources: KEYS.map((key) => ({ key, check: key === failedKey ? 'failed' : 'ok', car: key === failedKey ? null : 'not_found', reason: key === failedKey ? 'worker_offline' : null, asked: true })),
});
function stub(o: Record<string, unknown>) {
  return {
    id: STUB, vin: 'ZZTESTNOTFOUND001', status: 'error',
    vehicle: { title: null, body: null, displacement: null, transmission: null },
    sources: KEYS.map((k) => src(k, 'empty')), answer: null, photos: { urls: [], state: 'none', note: null }, damage: null,
    feedback: { allowed: false, sent: false, wrong: [] },
    error: 'ამ VIN კოდით მანქანა ვერ მოიძებნა: ოთხივე წყარო შემოწმდა და არცერთს არ აქვს ჩანაწერი.', errorCode: 'not_found',
    createdAt: AT, firstAnswerAt: null, finishedAt: AT, canRecheck: true, previousId: null, answerFrom: null,
    runs: [runRow(STUB, null, 'not_found'), runRow(STUB - 1, 'autohelperbot', 'sources_failed')],
    ...o,
  };
}

test('outcomes: "car not found" is an answer with check again; a source that could not be checked says why; the run history lists each check', async ({ page }) => {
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

  await page.goto(`/c/${STUB}`);
  const box = page.locator('[data-outcome="not_found"] .note-box');
  await expect(box).toContainText('ამ VIN კოდით მანქანა ვერ მოიძებნა');
  await expect(box).toContainText('მოგვიანებით');
  await expect(page.locator('[role="alert"]')).toHaveCount(0);          // an answer, not an error
  await expect(page.locator('article.source[data-state="empty"]')).toHaveCount(4);
  await expect(page.locator('.runs .item')).toHaveCount(2);
  await expect(page.locator('.runs .tag.warn')).toHaveCount(1);
  await shot(page, '9-not-found', true);
  await noSideScroll(page);

  await page.goto(`/c/${STUB + 1}`);
  const ahb = page.locator('article.source[data-source="autohelperbot"]');
  await expect(ahb).toContainText('ვერ შემოწმდა: სკრეიპერი იმ დროს ჩართული არ იყო.');
  await expect(page.locator('[data-outcome="sources_failed"] .error-box')).toContainText('ზოგი წყარო ვერ შემოწმდა');
  await shot(page, '10-could-not-check', true);

  await page.goto(`/c/${STUB}`);
  await page.getByRole('button', { name: 'თავიდან შემოწმება' }).click();
  await expect(page).toHaveURL(new RegExp(`/c/${STUB + 2}$`));
  expect(rechecked).toBe(1);
});

test('sign out ends the session', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: 'გასვლა' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);
});
