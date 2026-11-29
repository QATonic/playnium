/**
 * Plain Playwright against the flaky demo. Every test is marked `test.fail()`:
 * the suite is green only while these keep failing, which is exactly the point.
 * If one of them starts passing, either the demo lost its flakiness or Playwright
 * fixed the problem upstream — both worth knowing.
 */
import { test, expect } from '@playwright/test';

test('hydration: click before listeners attach does nothing', async ({ page }) => {
  test.fail(true, 'Playwright auto-wait sees an enabled button; the handler is not attached yet.');
  // The page hydrates only after the first interaction (or 2 s after load), so this single
  // click is dead however slow the machine is; playnium.spec.ts checks that premise.
  await page.goto('/hydration');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
});

test('busy-network: networkidle never settles', async ({ page }) => {
  test.fail(true, 'SSE stream + heartbeat polling keep the network busy forever.');
  await page.goto('/busy-network', { waitUntil: 'networkidle', timeout: 3000 });
  await expect(page.locator('#status')).toHaveText('loaded');
});

test('auth: three tests that sign in through the UI pay for three logins', async ({ browser }) => {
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

test('isolation: two workers writing to one account see each other\'s rows', async ({ playwright, baseURL }) => {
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

test('duplicates: strict mode violation from off-canvas mobile control', async ({ page }) => {
  test.fail(true, 'getByRole resolves to both the desktop and the off-canvas mobile Save button.');
  await page.goto('/duplicates');
  await page.getByRole('button', { name: 'Save' }).click({ timeout: 1000 });
  await expect(page.locator('#saved')).toBeVisible();
});
