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

// --- Init-script hardening (X-S02). No naive counterpart: these guard Playnium's own
// instrumentation against the page under test, not a Playwright pain point.

test('init script: exposes a frozen object of functions and stores URLs without query strings', async ({ page }) => {
  await page.goto('/fetch-replaced');
  const shape = await page.evaluate(() => {
    const p = (window as unknown as { __playnium: Record<string, unknown> }).__playnium;
    return {
      frozen: Object.isFrozen(p),
      version: p.__v,
      nonFunctions: Object.keys(p).filter((k) => k !== '__v' && typeof p[k] !== 'function'),
    };
  });
  expect(shape).toEqual({ frozen: true, version: 1, nonFunctions: [] });

  // Click and read in one evaluate: the ~800 ms request must still be open when we look.
  const pending = await page.evaluate(() => {
    document.getElementById('load')!.click();
    return (window as unknown as { __playnium: { pending(): string[] } }).__playnium.pending();
  });
  expect(pending).toEqual(['http://localhost:4310/api/data']); // once, no ?token=…, no #frag
});

test('init script: a fetch wrapper that delegates is counted once and can be restored', async ({ page }) => {
  await page.goto('/');
  const seen = await page.evaluate(async () => {
    const pending = () => (window as unknown as { __playnium: { pending(): string[] } }).__playnium.pending();
    const before = window.fetch;
    // What tracing/analytics SDKs do: wrap whatever fetch is there and call through.
    window.fetch = (...args: Parameters<typeof fetch>) => before(...args);
    const request = fetch('/api/heartbeat?n=1');
    const during = pending();
    await request;
    window.fetch = before; // ...and put the original back on teardown.
    return { during, after: pending(), restored: window.fetch === before };
  });
  expect(seen).toEqual({ during: ['/api/heartbeat'], after: [], restored: true });
});

test('init script: a fetch captured before an SDK patches window.fetch is still counted', async ({ page }) => {
  await page.goto('/');
  const seen = await page.evaluate(async () => {
    const pending = () => (window as unknown as { __playnium: { pending(): string[] } }).__playnium.pending();
    const captured = window.fetch; // e.g. createClient({ fetch: window.fetch }) at module load
    const patch = Object.assign((...args: Parameters<typeof fetch>) => captured(...args), { marker: 'sdk' });
    window.fetch = patch;
    const request = captured('/api/heartbeat?n=2');
    const during = pending();
    await request;
    // Properties the SDK put on its patch still read through window.fetch.
    return { during, marker: (window.fetch as unknown as { marker?: string }).marker };
  });
  expect(seen).toEqual({ during: ['/api/heartbeat'], marker: 'sdk' });
});

test('fetch-replaced: appIdle still tracks requests after the app swaps window.fetch', async ({ page, appIdle }) => {
  await page.goto('/fetch-replaced');
  await expect(page.locator('html')).toHaveAttribute('data-fetch-replaced', 'true');
  await page.getByRole('button', { name: 'Load data' }).click();
  await appIdle({ timeout: 5000 });
  // No retrying assertion here: the request must already be finished when appIdle returns.
  expect(await page.locator('#status').textContent()).toBe('loaded');
});

test('foreign-global: page code that overwrites window.__playnium cannot hang appIdle', async ({ page, appIdle }) => {
  // The page holds a request open forever, so only "that object is not ours" lets this
  // return. Keep a handle on our object to show the request really was tracked.
  await page.addInitScript(() => {
    const ours = (window as unknown as { __playnium: { pending(): string[] } }).__playnium;
    (window as unknown as { __pendingOf: () => string[] }).__pendingOf = () => ours.pending();
  });
  await page.goto('/foreign-global?clobber=1');
  expect(await page.evaluate(() => (window as unknown as { __pendingOf: () => string[] }).__pendingOf())).toEqual(['/api/never']);
  await appIdle({ timeout: 2000 });
  await expect(page.locator('#status')).toHaveText('ready');
});

// A `__playnium` that exists *before* our init script can only come from an earlier init
// script, so this test installs one ahead of the Playnium auto fixture.
const preOwned = test.extend({
  context: async ({ context }, use) => {
    await context.addInitScript(() => { (window as unknown as { __playnium: object }).__playnium = {}; });
    await use(context);
  },
});

preOwned('foreign-global: a pre-existing window.__playnium gets one warning and no install', async ({ page, appIdle }) => {
  const warnings: string[] = [];
  page.on('console', (m) => { if (m.type() === 'warning' && m.text().includes('[playnium]')) warnings.push(m.text()); });
  await page.goto('/foreign-global'); // holds a request open forever
  await appIdle({ timeout: 2000 });
  expect(warnings).toHaveLength(1);
  expect(await page.evaluate(() => Object.keys((window as unknown as { __playnium: object }).__playnium))).toEqual([]);
});
