/**
 * gotoReady on real React, Vue and Angular SSR pages (X-S06, X-S08, X-S09). The page loads
 * with hydration (or a lazy chunk) held; a plain goto has returned by then (the naive case).
 * gotoReady must still be waiting, return the framework's detector once it hydrates, and the
 * click right after must work.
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

// X-S09: Angular SSR, routed page hydrating after the root. contract=0: no event replay, so a
// click before hydration is lost (the naive case); default: the CLI's early event contract,
// as a CLI-built app ships. Zoneless Angular renders the list after the click's task, so the
// handler also counts clicks on the button at once (data-clicks): read synchronously, it
// proves the first click reached a handler, exactly once.
for (const { name, query } of [{ name: 'without event replay', query: '&contract=0' }, { name: 'with event replay (CLI default)', query: '' }]) {
  test(`angular ${name}: gotoReady returns hydrated:angular once the routed page hydrates, and the next click works`, async ({ page, request, gotoReady }) => {
    const key = randomUUID();
    const loaded = page.waitForEvent('load');
    let returned = false;
    const ready = gotoReady(`/angular?key=${key}${query}`).finally(() => { returned = true; });
    ready.catch(() => {});
    await loaded;
    await page.evaluate(() => 0);
    expect(returned).toBe(false);
    await request.post(`/api/release?key=${key}`);
    expect(await ready).toBe('hydrated:angular');
    expect(await page.locator('[ngh]').count()).toBe(0); // the routed page has hydrated
    await page.getByRole('button', { name: 'Add item' }).click();
    expect(await page.locator('#add').getAttribute('data-clicks')).toBe('1'); // synchronous
  });
}

// X-S09, the deterministic half: the route chunk is never released, so the routed page keeps
// its ngh. The root has __ngContext__ at once: a detector that looked only at the root would
// say hydrated:angular; the whole-page ngh rule (M1-S09) waits out hydrationTimeout.
test('angular: gotoReady does not call a page whose routed component still has ngh hydrated', async ({ page, request, gotoReady }, testInfo) => {
  const key = randomUUID();
  try {
    expect(await gotoReady(`/angular?key=${key}&contract=0`, { hydrationTimeout: 1000 })).toBe('appIdle:after-hydration-timeout');
    expect(testInfo.annotations.find((a) => a.type === 'playnium:gotoReady')?.description).toContain('fingerprint: ngh');
    expect(await page.locator('app-root').evaluate((el) => (el as unknown as { __ngContext__?: unknown }).__ngContext__ !== undefined)).toBe(true);
    expect(await page.locator('add-item-page[ngh]').count()).toBe(1); // the route is what is left
  } finally {
    await request.post(`/api/release?key=${key}`);
  }
});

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

// X-S09 finding, plain Playwright: with the Angular CLI's early event contract (the default
// whenever hydration replays events), a click before the route hydrates is recorded and
// replayed once it hydrates. Not lost, only late: what gotoReady saves here is the wait.
plainTest('angular: scenario check — with event replay a click before hydration is replayed, not lost', async ({ page, request }) => {
  const key = randomUUID();
  await page.goto(`/angular?key=${key}`);
  expect(await page.evaluate(() => document.querySelectorAll('[ngh]').length)).toBeGreaterThan(0); // not hydrated yet
  await page.getByRole('button', { name: 'Add item' }).click();
  await request.post(`/api/release?key=${key}`);
  await expect(page.locator('#items li')).toHaveCount(1);
});

// Guards the scenario: with hydration released, a plain click works, so the naive failure is
// the hydration gap and not a broken app.
plainTest('angular: scenario check — after hydration a plain click works', async ({ page }) => {
  await page.goto('/angular?contract=0'); // no key: the route chunk is served at once
  await page.waitForFunction(() => document.querySelectorAll('[ngh]').length === 0);
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.locator('#items li')).toHaveCount(1);
});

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
