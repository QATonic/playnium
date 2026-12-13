/**
 * Plain Playwright against the flaky demo. Every test is marked `test.fail()`:
 * the suite is green only while these keep failing, which is exactly the point.
 * If one of them starts passing, either the demo lost its flakiness or Playwright
 * fixed the problem upstream — both worth knowing.
 */
import { test, expect, errors } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { nestedRun } from './nestedRun';

/**
 * The failure each case must produce. A test.fail() case passes on *any* failure, so on its
 * own it cannot tell "plain Playwright hit the pain point" from "the scenario broke" (a 404,
 * a crashed server, a typo). `scripts/check-eval.mjs` matches every failure of a case
 * against this pattern (whole message, ANSI codes stripped) and fails the eval otherwise.
 */
const failsWith = (pattern: RegExp) => ({ annotation: { type: 'eval:expected-error', description: pattern.source } });

test('hydration: click before listeners attach does nothing', failsWith(/expect\(locator\)\.toHaveCount\(expected\) failed[\s\S]*Locator:\s+locator\('#items li'\)[\s\S]*Received: 0/), async ({ page, request }) => {
  test.fail(true, 'Playwright auto-wait sees an enabled button; the handler is not attached yet.');
  // The server holds the page's hydration bundle until this test releases it, so the click
  // lands before any handler exists, on any machine (see the demo README). The release
  // comes after the click: the page then hydrates, but the click is already lost.
  const key = randomUUID();
  await page.goto(`/hydration?key=${key}`);
  await page.getByRole('button', { name: 'Add item' }).click();
  await request.post(`/api/hydration/release?key=${key}`);
  await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
});

test('angular: a click before an SSR Angular app hydrates is lost', failsWith(/expect\(locator\)\.toHaveCount\(expected\) failed[\s\S]*Locator:\s+locator\('#items li'\)[\s\S]*Received: 0/), async ({ page, request }) => {
  test.fail(true, 'goto returns at load; the server-rendered button has no handler until Angular hydrates.');
  const key = randomUUID();
  await page.goto(`/framework-shell?fw=angular&key=${key}`);
  await page.getByRole('button', { name: 'Add item' }).click();
  await request.post(`/api/hydration/release?key=${key}`);
  await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
});

test('busy-network: networkidle never settles', failsWith(/page\.goto: Timeout \d+ms exceeded[\s\S]*waiting until "networkidle"/), async ({ page }) => {
  test.fail(true, 'SSE stream + heartbeat polling keep the network busy forever.');
  // eslint-disable-next-line playwright/no-networkidle -- the naive case: what the preset bans, failing
  await page.goto('/busy-network', { waitUntil: 'networkidle', timeout: 3000 });
  await expect(page.locator('#status')).toHaveText('loaded');
});

test('busy-network: a networkidle timeout does not say what held it open', failsWith(/expect\(received\)\.toMatch\(expected\)[\s\S]*Expected pattern: \/open streams/), async ({ page }) => {
  test.fail(true, 'Playwright reports the timeout, not the SSE stream that kept the network busy.');
  await page.goto('/busy-network');
  await expect(page.locator('#status')).toHaveText('loaded');
  // eslint-disable-next-line playwright/no-networkidle -- the naive case: what the preset bans, failing
  const error = await page.waitForLoadState('networkidle', { timeout: 500 }).then(() => null, (e: Error) => e);
  // It did time out (if networkidle ever settles here, this fails with another reason and
  // check-eval flags it); the point is what the message leaves out.
  expect(error).toBeInstanceOf(errors.TimeoutError);
  expect(error!.message).toMatch(/open streams/);
});

test('auth: three tests that sign in through the UI pay for three logins', failsWith(/expect\(received\)\.toBeLessThan\(expected\)/), async ({ browser }) => {
  test.fail(true, 'Each test starts signed out, so each one waits for the 700 ms sign-in again.');
  const LOGIN_MS = 700; // fixed delay of /api/login in server.ts
  const started = Date.now();
  // Three fresh contexts stand in for three tests: a new test always gets a new context.
  for (const n of [1, 2, 3]) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto('/login');
    await page.getByLabel('User').fill(`naive-${n}`);
    await page.getByLabel('Password').fill('demo-password');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('heading', { name: 'Dashboard' })).toBeVisible();
    await context.close();
  }
  // What a suite should cost: one login, not one per test.
  expect(Date.now() - started).toBeLessThan(3 * LOGIN_MS);
});

test('auth: a session that expires between two tests leaves the second one signed out', failsWith(/expect\(received\)\.toBe\(expected\)[\s\S]*Expected: 200[\s\S]*Received: 401/), async ({ browser, playwright, baseURL }) => {
  test.fail(true, 'The suite signs in once and reuses the session; nothing signs in again when the server ends it.');
  const user = `naive-expiry-${process.pid}-${Date.now()}`;
  const api = await playwright.request.newContext({ baseURL });
  await api.post('/api/login', { data: { user, password: 'demo-password' } });
  const session = await api.storageState();
  // Two contexts with the stored session stand in for two tests in one worker.
  const first = await browser.newContext({ storageState: session });
  const firstPage = await first.newPage();
  await firstPage.goto('/dashboard');
  await expect(firstPage.locator('#user')).toHaveText(user);
  await first.close();
  // Between the tests the server ends the session, as a token timeout does on a long CI run.
  await api.post(`/api/_expire?user=${user}`);
  await api.dispose();
  const second = await browser.newContext({ storageState: session });
  const response = await (await second.newPage()).goto('/dashboard');
  await second.close();
  expect(response?.status()).toBe(200);
});

test('auth: a test that signs out breaks the shared session for the next test', failsWith(/expect\(received\)\.toBe\(expected\)[\s\S]*Expected: 200[\s\S]*Received: 401/), async ({ browser, playwright, baseURL }) => {
  test.fail(true, 'One stored session per role is shared by every test; a logout test ends it for all of them.');
  const user = `naive-logout-${process.pid}-${Date.now()}`;
  const api = await playwright.request.newContext({ baseURL });
  await api.post('/api/login', { data: { user, password: 'demo-password' } });
  const session = await api.storageState();
  await api.dispose();
  // Two contexts with the stored session stand in for two tests in one worker.
  const first = await browser.newContext({ storageState: session });
  const firstPage = await first.newPage();
  await firstPage.goto('/dashboard');
  await firstPage.request.post('/api/logout'); // the first test tests signing out
  await first.close();
  const second = await browser.newContext({ storageState: session });
  const response = await (await second.newPage()).goto('/dashboard');
  await second.close();
  expect(response?.status()).toBe(200);
});

test.describe('auth: one stored session per test', () => {
  // The usual setup: the suite's storageState is the user's stored session.
  test.use({
    storageState: async ({ playwright, baseURL }, use) => {
      const api = await playwright.request.newContext({ baseURL });
      await api.post('/api/login', { data: { user: `naive-roles-${process.pid}-${Date.now()}`, password: 'demo-password' } });
      const state = await api.storageState();
      await api.dispose();
      await use(state);
    },
  });

  test('auth: a second context for an admin in the same test is the stored user again', failsWith(/expect\(received\)\.toBe\(expected\)[\s\S]*Expected: "admin"[\s\S]*Received: "user"/), async ({ browser }) => {
    test.fail(true, 'A context a test creates gets the test\'s storageState; a second role needs its own login and wiring.');
    const context = await browser.newContext(); // meant for the admin
    const admin = await context.newPage();
    await admin.goto('/dashboard');
    const role = await admin.locator('#role').textContent();
    await context.close();
    expect(role).toBe('admin');
  });
});

test('auth: an API login to a two-factor account with only the password is rejected', failsWith(/expect\(received\)\.toBe\(expected\)[\s\S]*Expected: 200[\s\S]*Received: 401/), async ({ request }) => {
  test.fail(true, 'The account needs a one-time code; Playwright ships no TOTP helper, so teams script the UI or add otpauth.');
  const response = await request.post('/api/login', { data: { user: `2fa-naive-${process.pid}`, password: 'demo-password' } });
  expect(response.status()).toBe(200);
});

test('isolation: two workers writing to one account see each other\'s rows', failsWith(/expect\(received\)\.toEqual\(expected\)[\s\S]*"b-1"/), async ({ playwright, baseURL }) => {
  test.fail(true, 'Browser contexts are isolated; the backend is not. Both workers write to the same tenant.');
  // Two request contexts stand in for two workers. Real workers collide only when their
  // timing overlaps; a fixed order makes the collision happen on every run.
  const workerA = await playwright.request.newContext({ baseURL });
  const workerB = await playwright.request.newContext({ baseURL });
  await workerA.post('/api/items', { data: { name: 'a-1' } });
  await workerB.post('/api/items', { data: { name: 'b-1' } });
  await workerA.post('/api/items', { data: { name: 'a-2' } });
  const { items } = (await (await workerA.get('/api/items')).json()) as { items: string[] };
  await workerA.dispose();
  await workerB.dispose();
  expect(items).toEqual(['a-1', 'a-2']); // what worker A wrote, and nothing else
});

test('duplicates: strict mode violation from off-canvas mobile control', failsWith(/strict mode violation: getByRole\('button', \{ name: 'Save' \}\) resolved to 2 elements/), async ({ page }) => {
  test.fail(true, 'getByRole resolves to both the desktop and the off-canvas mobile Save button.');
  await page.goto('/duplicates');
  await page.getByRole('button', { name: 'Save' }).click({ timeout: 1000 });
  await expect(page.locator('#saved')).toBeVisible();
});

// M1-S07: an assertion nobody awaits. expect.poll and toPass then keep running after the
// test has ended, and the test passes without their result. A nested run, because the
// outcome under test is the whole test's.
test('unawaited: a test whose only assertion fails passes when nobody awaits it', failsWith(/Expected: "failed"\s+Received: "passed"/), async ({ baseURL }, testInfo) => {
  test.fail(true, 'Plain Playwright ends the test before the unawaited expect.poll settles; nothing reports it.');
  test.setTimeout(300_000);
  const { output, dir } = await nestedRun(testInfo, baseURL, `
import { test, expect } from '@playwright/test';
test('poll not awaited', async () => {
  expect.poll(() => 1, { timeout: 60_000 }).toBe(2);
});
`);
  try {
    const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8'));
    expect(report.suites[0].specs[0].tests[0].results[0].status, output).toBe('failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// M4-S02: a test the team already knows is flaky fails tonight's run. Plain Playwright has no
// quarantine: the run is red (exit 1) until someone skips the test, and a .skip is forgotten.
test('quarantine: a known-flaky test that fails turns the whole run red', failsWith(/Expected: 0\s+Received: 1/), async ({ baseURL }, testInfo) => {
  test.fail(true, 'Plain Playwright counts every failure against the run; nothing marks a test as known-flaky.');
  test.setTimeout(300_000);
  const { code, output, dir } = await nestedRun(testInfo, baseURL, `
import { test, expect } from '@playwright/test';
test('known flaky: rounding', () => { expect(0.1 + 0.2).toBe(0.3); });
test('healthy', () => {});
`);
  try {
    expect(code, output).toBe(0);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
