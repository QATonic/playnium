/**
 * Plain Playwright against real server-rendered React, Vue and Angular pages. The button is in
 * the server's HTML, enabled and visible, before the framework has attached anything to it.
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

// X-S09: Angular SSR whose routed page (a lazy loadComponent route, chunk held until the
// release) hydrates after the root. contract=0: no early event contract, so no event replay
// (a server that does not inline the CLI's contract script): the click is lost. With the
// CLI's contract the click is replayed instead (scenario check in playnium.spec.ts).
test('angular: a click before the routed page hydrates is lost without event replay', failsWith(/expect\(locator\)\.toHaveCount\(expected\) failed[\s\S]*Locator:\s+locator\('#items li'\)[\s\S]*Received: 0/), async ({ page, request }) => {
  test.fail(true, 'goto returns at load; the route has not hydrated, so the click reaches a button with no handler.');
  const key = randomUUID();
  await page.goto(`/angular?key=${key}&contract=0`);
  await page.getByRole('button', { name: 'Add item' }).click();
  await request.post(`/api/release?key=${key}`); // the route hydrates now; the click is already gone
  await page.waitForFunction(() => document.querySelectorAll('[ngh]').length === 0);
  await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
});

// X-S08: React hydrates the root at once; the button's Suspense boundary waits for its lazy
// chunk (/chunk.js, held until the release). React 19 does not replay a click that reached a
// dehydrated boundary: it is gone.
test('react-suspense: a click inside a dehydrated Suspense boundary is lost', failsWith(/expect\(locator\)\.toHaveCount\(expected\) failed[\s\S]*Locator:\s+locator\('#items li'\)[\s\S]*Received: 0/), async ({ page, request }) => {
  test.fail(true, 'goto returns at load; the root is hydrated but the boundary is not, so the click is dropped.');
  const key = randomUUID();
  await page.goto(`/react-suspense?key=${key}`);
  await page.getByRole('button', { name: 'Add item' }).click();
  await request.post(`/api/release?key=${key}`); // the boundary hydrates now; the click is already gone
  await page.waitForFunction(() => Object.keys(document.getElementById('add') ?? {}).some((k) => k.startsWith('__reactFiber$')));
  await expect(page.locator('#items li')).toHaveCount(1, { timeout: 1000 });
});
