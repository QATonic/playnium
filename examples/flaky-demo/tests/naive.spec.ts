/**
 * Plain Playwright against the flaky demo. Every test is marked `test.fail()`:
 * the suite is green only while these keep failing, which is exactly the point.
 * If one of them starts passing, either the demo lost its flakiness or Playwright
 * fixed the problem upstream — both worth knowing.
 */
import { test, expect } from '@playwright/test';

test('hydration: click before listeners attach does nothing', async ({ page }) => {
  test.fail(true, 'Playwright auto-wait sees an enabled button; the handler is not attached yet.');
  await page.goto('/hydration');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
});

test('busy-network: networkidle never settles', async ({ page }) => {
  test.fail(true, 'SSE stream + heartbeat polling keep the network busy forever.');
  await page.goto('/busy-network', { waitUntil: 'networkidle', timeout: 3000 });
  await expect(page.locator('#status')).toHaveText('loaded');
});

test('duplicates: strict mode violation from off-canvas mobile control', async ({ page }) => {
  test.fail(true, 'getByRole resolves to both the desktop and the off-canvas mobile Save button.');
  await page.goto('/duplicates');
  await page.getByRole('button', { name: 'Save' }).click({ timeout: 1000 });
  await expect(page.locator('#saved')).toBeVisible();
});
