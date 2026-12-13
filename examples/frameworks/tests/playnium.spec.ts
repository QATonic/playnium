/**
 * gotoReady on real React and Vue SSR pages (X-S06). The page loads with hydration held; a
 * plain goto has returned by then (the naive case). gotoReady must still be waiting, return
 * the framework's detector once it hydrates, and the click right after must work.
 */
import { test, expect } from '@playnium/fixtures';
import { test as plainTest } from '@playwright/test';
import { randomUUID } from 'node:crypto';

for (const framework of ['react', 'vue'] as const) {
  test(`${framework}: gotoReady returns hydrated:${framework}, and the next click works`, async ({ page, request, gotoReady }) => {
    const key = randomUUID();
    const loaded = page.waitForEvent('load');
    let returned = false;
    const ready = gotoReady(`/${framework}?key=${key}`).finally(() => { returned = true; });
    ready.catch(() => {}); // a failed assertion below must not leave an unhandled rejection
    await loaded;
    // One round trip after load: a plain goto would have resolved by now (the naive case).
    await page.evaluate(() => 0);
    expect(returned).toBe(false);
    await request.post(`/api/release?key=${key}`);
    expect(await ready).toBe(`hydrated:${framework}`);
    await page.getByRole('button', { name: 'Add item' }).click();
    expect(await page.locator('#items li').count()).toBe(1); // synchronous: the first click worked
  });
}

// Guards the scenario: with hydration released, a plain click works, so the naive failure is
// the hydration gap and not a broken app.
for (const framework of ['react', 'vue'] as const) {
  plainTest(`${framework}: scenario check — after hydration a plain click works`, async ({ page }) => {
    await page.goto(`/${framework}`); // no key: hydrates as soon as the bundle runs
    await expect(page.locator('#items')).toBeAttached();
    await page.waitForFunction(() => document.getElementById('root') ? Object.keys(document.getElementById('root')!).some((k) => k.startsWith('__reactContainer$')) : !!(document.getElementById('app') as unknown as { __vue_app__?: unknown }).__vue_app__);
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.locator('#items li')).toHaveCount(1);
  });
}
