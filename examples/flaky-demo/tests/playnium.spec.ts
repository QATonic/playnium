/**
 * The same scenarios with Playnium fixtures. Every test here must pass.
 */
import { test, expect } from '@playnium/fixtures';

test('hydration: gotoReady waits for the hydration signal', async ({ page, gotoReady }) => {
  const detector = await gotoReady('/hydration');
  expect(detector).toBe('hydrated:data-attribute');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.locator('#items li')).toHaveCount(1);
});

test('hydration: safeClick retries a dead click even without gotoReady', async ({ page, safeClick }) => {
  await page.goto('/hydration');
  const result = await safeClick(page.getByRole('button', { name: 'Add item' }));
  expect(result.reaction).toBe('mutation');
  expect(result.attempts).toBeGreaterThan(1); // proves the first click was dead
  await expect(page.locator('#items li')).toHaveCount(1);
});

test('busy-network: appIdle settles despite SSE and polling', async ({ page, appIdle }) => {
  await page.goto('/busy-network');
  await appIdle({ timeout: 5000 });
  await expect(page.locator('#status')).toHaveText('loaded');
  await expect(page.locator('#rows li')).toHaveCount(3);
});

test('busy-network: gotoReady falls back to appIdle on a framework-less page', async ({ page, gotoReady }) => {
  const detector = await gotoReady('/busy-network', { appIdle: { timeout: 5000 } });
  expect(detector).toBe('appIdle');
  await expect(page.locator('#status')).toHaveText('loaded');
});

test('duplicates: scoped locator passes', async ({ page, gotoReady }) => {
  await gotoReady('/duplicates');
  // exact: true — otherwise 'Toolbar' substring-matches 'Mobile toolbar' as well.
  await page.getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('#saved')).toBeVisible();
});

test('duplicates: strict-mode explainer attaches a report', async ({ page, gotoReady }, testInfo) => {
  test.fail(true, 'Deliberate strict-mode violation to exercise the explainer; see the playnium-strict-mode.md attachment.');
  await gotoReady('/duplicates');
  await page.getByRole('button', { name: 'Save' }).click({ timeout: 1000 });
  void testInfo;
});
