/**
 * Runs in the `suite-options` project (M1-S14), whose config-level `playnium` signs in as
 * SUITE_USER and ignores `/api/heartbeat`. A file-level `test.use({ playnium })` must keep
 * the keys it does not set, and can still switch one off by setting it explicitly.
 * No naive counterpart: plain Playwright has no such option; the bug was ours.
 */
import { test, expect } from '@playnium/fixtures';
import type { Page } from '@playwright/test';

// The user the project's login signs in as (playwright.config.ts).
const SUITE_USER = 'suite-options';

// The heartbeat polls every 300 ms, so 700 ms of quiet exists only while it is ignored: a
// stalled page would have to skip more than one beat to fake it.
const settleBusyNetwork = async (page: Page, appIdle: (o?: { timeout?: number; quietMs?: number }) => Promise<void>) => {
  await page.goto('/busy-network');
  await appIdle({ timeout: 5000, quietMs: 700 });
  return page.locator('#rows li').count();
};

test('with no file override the suite session applies', async ({ page }) => {
  const response = await page.goto('/dashboard');
  expect(response?.status()).toBe(200);
  await expect(page.locator('#user')).toHaveText(SUITE_USER);
});

test.describe('a file that sets another key', () => {
  test.use({ playnium: { explainStrictMode: false } });

  test('keeps the suite sign-in', async ({ page }) => {
    const response = await page.goto('/dashboard');
    expect(response?.status()).toBe(200);
    await expect(page.locator('#user')).toHaveText(SUITE_USER);
  });

  test('keeps the suite ignore pattern', async ({ page, appIdle }) => {
    expect(await settleBusyNetwork(page, appIdle)).toBe(3);
  });
});

test.describe('a file that sets one key of a nested object', () => {
  test.use({ playnium: { appIdle: { longLivedMs: 20_000 } } });

  test('keeps the suite keys beside it', async ({ page, appIdle }) => {
    expect(await settleBusyNetwork(page, appIdle)).toBe(3);
  });
});

test.describe('a file that sets auth: undefined', () => {
  test.use({ playnium: { auth: undefined } });

  test('starts signed out', async ({ page }) => {
    const response = await page.goto('/dashboard');
    expect(response?.status()).toBe(401);
  });
});

test.describe('a file that sets an array', () => {
  test.use({ playnium: { appIdle: { ignore: [] } } });

  test('replaces the suite array instead of adding to it', async ({ page, appIdle }) => {
    await page.goto('/busy-network');
    await expect(appIdle({ timeout: 2000, quietMs: 700 })).rejects.toThrow(/Timeout 2000ms exceeded/);
  });
});
