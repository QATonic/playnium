/**
 * Plain Playwright against real server-rendered React and Vue pages. The button is in the
 * server's HTML, enabled and visible, before the framework has attached anything to it.
 */
import { test, expect } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// The failure each case must produce; scripts/check-eval.mjs matches it (see flaky-demo).
const failsWith = (pattern: RegExp) => ({ annotation: { type: 'eval:expected-error', description: pattern.source } });

for (const framework of ['react', 'vue'] as const) {
  test(`${framework}: a click before hydration is lost`, failsWith(/expect\(locator\)\.toHaveCount\(expected\) failed[\s\S]*Locator:\s+locator\('#items li'\)[\s\S]*Received: 0/), async ({ page, request }) => {
    test.fail(true, `goto returns at load; ${framework} has not hydrated, so the click reaches a button with no handler.`);
    const key = randomUUID();
    await page.goto(`/${framework}?key=${key}`);
    await page.getByRole('button', { name: 'Add item' }).click();
    await request.post(`/api/release?key=${key}`); // hydrates now; the click is already gone
    await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
  });
}
