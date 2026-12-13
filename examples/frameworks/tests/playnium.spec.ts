/**
 * gotoReady on real React and Vue SSR pages (X-S06). The page loads with hydration held; a
 * plain goto has returned by then (the naive case). gotoReady must still be waiting, return
 * the framework's detector once it hydrates, and the click right after must work.
 */
import { test, expect } from '@playnium/fixtures';
import { test as plainTest } from '@playwright/test';
import { randomUUID } from 'node:crypto';

// react-suspense (X-S08): the root is React's before load; only the button's Suspense boundary
// waits for its chunk. gotoReady must wait for the boundary, not just the root.
const PAGES = [
  { path: 'react', detector: 'react' },
  { path: 'vue', detector: 'vue' },
  { path: 'react-suspense', detector: 'react' },
] as const;

for (const { path: framework, detector } of PAGES) {
  test(`${framework}: gotoReady returns hydrated:${detector}, and the next click works`, async ({ page, request, gotoReady }) => {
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
    expect(await ready).toBe(`hydrated:${detector}`);
    await page.getByRole('button', { name: 'Add item' }).click();
    expect(await page.locator('#items li').count()).toBe(1); // synchronous: the first click worked
  });
}

// X-S08, the deterministic half: the chunk is never released, so the boundary cannot hydrate.
// The root is React's before load, so a detector that only looks at the root says
// "hydrated" at once; one that sees the dehydrated boundary waits out hydrationTimeout.
test('react-suspense: gotoReady does not call a page with a dehydrated Suspense boundary hydrated', async ({ page, request, gotoReady }, testInfo) => {
  const key = randomUUID();
  try {
    expect(await gotoReady(`/react-suspense?key=${key}`, { hydrationTimeout: 1000 })).toBe('appIdle:after-hydration-timeout');
    expect(testInfo.annotations.find((a) => a.type === 'playnium:gotoReady')?.description).toContain('fingerprint: dehydrated Suspense boundary');
    expect(await page.locator('#add').evaluate((el) => Object.keys(el).some((k) => k.startsWith('__reactFiber$')))).toBe(false);
  } finally {
    await request.post(`/api/release?key=${key}`); // frees the held chunk request on the server
  }
});

// Guards the scenario: with hydration released, a plain click works, so the naive failure is
// the hydration gap and not a broken app.
for (const framework of ['react', 'vue', 'react-suspense'] as const) {
  plainTest(`${framework}: scenario check — after hydration a plain click works`, async ({ page }) => {
    await page.goto(`/${framework}`); // no key: hydrates (and the chunk loads) as soon as the bundle runs
    await expect(page.locator('#items')).toBeAttached();
    // React: the button itself has its fiber (inside the boundary too); Vue: the app is mounted.
    await page.waitForFunction(() => document.getElementById('root') ? Object.keys(document.getElementById('add')!).some((k) => k.startsWith('__reactFiber$')) : !!(document.getElementById('app') as unknown as { __vue_app__?: unknown }).__vue_app__);
    await page.getByRole('button', { name: 'Add item' }).click();
    await expect(page.locator('#items li')).toHaveCount(1);
  });
}
