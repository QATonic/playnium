/**
 * The same scenarios with Playnium fixtures. Every test here must pass.
 */
import { test, expect } from '@playnium/fixtures';
import type { APIRequestContext } from '@playwright/test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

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

// --- authProvider (M1-S01): sign in once per worker through the API, reuse the session.

// Unique per worker process and per run, so the server's per-user login counter is ours alone.
const AUTH_USER = `eval-${process.pid}-${Date.now()}`;
const loginCount = async (request: APIRequestContext, user: string) =>
  ((await (await request.get('/api/_stats')).json()) as { logins: Record<string, number> }).logins[user] ?? 0;

test.describe('auth: one API login serves every test in the worker', () => {
  // Serial keeps the three tests in one worker, which is what "once per worker" is about.
  test.describe.configure({ mode: 'serial' });
  test.use({
    playnium: {
      auth: {
        login: async ({ request }) => {
          await request.post('/api/login', { data: { user: AUTH_USER, password: 'demo-password' } });
        },
      },
    },
  });

  for (const n of [1, 2, 3]) {
    test(`test ${n} of 3 starts signed in`, async ({ page, request }) => {
      await page.goto('/dashboard');
      await expect(page.locator('#user')).toHaveText(AUTH_USER);
      expect(await loginCount(request, AUTH_USER)).toBe(1);
    });
  }

  test('the session file is owner-only and keyed by role and baseURL hash', async ({}, testInfo) => {
    const dir = join(dirname(testInfo.config.configFile!), '.playnium', 'auth');
    const files = readdirSync(dir).filter((f) => /^default-[0-9a-f]{12}\.json$/.test(f));
    expect(files).toHaveLength(1);
    const file = join(dir, files[0]!);
    const state = JSON.parse(readFileSync(file, 'utf8')) as { cookies: Array<{ name: string }> };
    expect(state.cookies.map((c) => c.name)).toEqual(['session']);
    // Windows has no owner-only mode bits to check.
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600);
  });

  test.describe('opt out', () => {
    test.use({ storageState: { cookies: [], origins: [] } });
    test('a storageState set with test.use() wins, so a test can start signed out', async ({ page }) => {
      const response = await page.goto('/dashboard');
      expect(response?.status()).toBe(401);
    });
  });
});

test.describe('auth: a rejected login', () => {
  test.describe.configure({ mode: 'serial' });
  const user = `${AUTH_USER}-rejected`;
  const errors: Array<string | undefined> = [];

  test.describe('with a login the API answers with 401', () => {
    test.use({
      playnium: {
        auth: {
          login: async ({ request }) => {
            await request.post('/api/login', { data: { user, password: 'wrong' } });
          },
        },
      },
    });
    // Setup fails before the test body runs, so the error is collected here and checked
    // by the passing test below: an assertion inside a test.fail() case proves nothing.
    test.afterEach(async ({}, testInfo) => { errors.push(testInfo.error?.message); });

    for (const n of [1, 2]) {
      // Deliberate: the login is rejected, so there is no session to start from. Declared
      // with test.fail(title, …) because the body, and a test.fail() inside it, never runs.
      test.fail(`test ${n} of 2 fails during setup`, async ({ page }) => {
        await page.goto('/dashboard');
      });
    }
  });

  test('the error names the role and the status code, and the login was attempted once', async ({ request }) => {
    expect(errors).toHaveLength(2);
    for (const message of errors) {
      expect(message).toContain('[playnium] auth: login for role "default" failed:');
      expect(message).toContain('401');
    }
    const stats = (await (await request.get('/api/_stats')).json()) as { attempts: Record<string, number> };
    expect(stats.attempts[user]).toBe(1);
  });
});
