/**
 * The same scenarios with Playnium fixtures. Every test here must pass.
 */
import { test, expect, pendingRequests, appIdle, installPlaynium, totp, idleDiagnostics } from '@playnium/fixtures';
import { test as plainTest, errors, type APIRequestContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { nestedRun } from './nestedRun';

const hydrated = (page: Page) => page.evaluate(() => document.documentElement.getAttribute('data-hydrated'));
// Clicks the demo page counted itself (/double-submit, /busy-dead).
const demoClicks = (page: Page) => page.evaluate(() => (window as unknown as { __demo: { clicks(): number } }).__demo.clicks());

test('hydration: gotoReady waits for the hydration signal', async ({ page, gotoReady }) => {
  // No key: this flow never releases the bundle, so the page hydrates 2 s after load by itself.
  const detector = await gotoReady('/hydration');
  expect(detector).toBe('hydrated:data-attribute');
  expect(await hydrated(page)).toBe('true');
  await page.getByRole('button', { name: 'Add item' }).click();
  await expect(page.locator('#items li')).toHaveCount(1);
});

test('hydration: safeClick waits for the handler, then clicks once', async ({ page, request, safeClick }) => {
  const key = randomUUID();
  await page.goto(`/hydration?key=${key}`);
  // safeClick starts while the bundle is held, so it cannot click before the release below:
  // a plain click at this point is dead (the naive case).
  const clicking = safeClick(page.getByRole('button', { name: 'Add item' }));
  expect(await hydrated(page)).toBe('false');
  await request.post(`/api/hydration/release?key=${key}`);
  const result = await clicking;
  expect(result).toEqual({ attempts: 1, reaction: 'mutation' });
  expect(await page.locator('#items li').count()).toBe(1); // synchronous: the one click worked
});

test('hydration: safeClick follows the locator when hydration replaces the node', async ({ page, request, safeClick }) => {
  const key = randomUUID();
  await page.goto(`/hydration?key=${key}&swap=1`);
  const clicking = safeClick(page.getByRole('button', { name: 'Add item' }));
  await request.post(`/api/hydration/release?key=${key}`);
  // The server's button never gets a handler; its replacement does.
  expect(await clicking).toEqual({ attempts: 1, reaction: 'mutation' });
  expect(await page.locator('#items li').count()).toBe(1);
});

// Guards the scenario itself. The naive case is a test.fail(), so it cannot tell a dead click
// from any other failure; this case proves, on every run, that a click sent before the
// release does nothing even once the page has hydrated. Plain Playwright, no Playnium
// instrumentation: the same conditions as the naive case.
plainTest('hydration: scenario check — a click before the release is lost', async ({ page, request }) => {
  const key = randomUUID();
  await page.goto(`/hydration?key=${key}`);
  await page.getByRole('button', { name: 'Add item' }).click();
  expect(await hydrated(page)).toBe('false');
  await request.post(`/api/hydration/release?key=${key}`);
  await expect(page.locator('html')).toHaveAttribute('data-hydrated', 'true');
  expect(await page.locator('#items li').count()).toBe(0); // the click did nothing
});

test('double-submit: safeClick clicks a working control once even when nothing visible happens', async ({ page, request, safeClick }) => {
  const key = randomUUID();
  await page.goto(`/double-submit?key=${key}`);
  const result = await safeClick(page.getByRole('button', { name: 'Pay' }));
  expect(result).toEqual({ attempts: 1, reaction: 'handled' });
  // Any second click would have been sent inside safeClick, so this count is final.
  expect(await demoClicks(page)).toBe(1);
  // The order beacon leaves 1 s after the click; exactly one arrives.
  await expect.poll(async () => ((await (await request.get(`/api/orders?key=${key}`)).json()) as { orders: number }).orders).toBe(1);
});

test('busy-dead: safeClick refuses a button with no handler, however busy the page is', async ({ page, safeClick }) => {
  await page.goto('/busy-dead');
  await expect(safeClick(page.getByRole('button', { name: 'Save' }), { attempts: 2, reactionMs: 300 }))
    .rejects.toThrow(/no handler attached/);
  expect(await demoClicks(page)).toBe(0); // refused before clicking
});

test('busy-dead: with strict: false it clicks once and reports what it saw', async ({ page, safeClick }) => {
  await page.goto('/busy-dead');
  const result = await safeClick(page.getByRole('button', { name: 'Save' }), { attempts: 1, reactionMs: 300, strict: false });
  // The clock ticked: page-wide mutations are reported, not used to decide anything (README Limits).
  expect(result).toEqual({ attempts: 1, reaction: 'mutation' });
  expect(await demoClicks(page)).toBe(1);
});

type Probe = { handled(el: Element): boolean };

test('listener hook: add/remove is tracked exactly and stays invisible to the page', async ({ page }) => {
  await page.goto('/busy-dead');
  const seen = await page.evaluate(() => {
    const p = (window as unknown as { __playnium: Probe }).__playnium;
    const btn = document.getElementById('save')!;
    const fn = () => {};
    const out: Record<string, unknown> = { native: String(EventTarget.prototype.addEventListener).includes('[native code]') };
    out.before = p.handled(btn);
    btn.removeEventListener('click', fn); // never added: must not go below zero
    btn.addEventListener('click', fn);
    btn.addEventListener('click', fn);    // duplicate: the DOM ignores it, so must we
    out.added = p.handled(btn);
    btn.removeEventListener('click', fn, true); // other capture flag: the DOM keeps the listener
    out.wrongCapture = p.handled(btn);
    btn.removeEventListener('click', fn);
    out.removed = p.handled(btn);
    btn.addEventListener('keydown', fn);  // not a click-type event
    out.keydown = p.handled(btn);
    btn.onclick = () => {};
    out.onclick = p.handled(btn);
    btn.onclick = null;
    const host = document.createElement('div');
    const inner = host.attachShadow({ mode: 'open' }).appendChild(document.createElement('span'));
    document.body.appendChild(host);
    host.addEventListener('pointerdown', fn);
    out.shadowHost = p.handled(inner);
    return out;
  });
  expect(seen).toEqual({
    native: true, before: false, added: true, wrongCapture: true, removed: false, keydown: false, onclick: true, shadowHost: true,
  });
});

test('listener hook: Playwright\'s own listeners do not make a dead button look handled', async ({ page }) => {
  // Taking an element handle in the main world makes Playwright add capture-phase click
  // listeners to `window` (its hit-target checks). The rule stops at `document` for that
  // reason; if Playwright ever moved them lower, this case would turn red.
  await page.goto('/busy-dead');
  const save = page.getByRole('button', { name: 'Save' });
  await save.click();
  const seen = await save.evaluate((el) => {
    const p = (window as unknown as { __playnium: Probe }).__playnium;
    return { save: p.handled(el), body: p.handled(document.body), document: p.handled(document as unknown as Element) };
  });
  expect(seen).toEqual({ save: false, body: false, document: false });
});

test('busy-network: appIdle settles despite SSE and polling', async ({ page, appIdle }) => {
  await page.goto('/busy-network');
  await appIdle({ timeout: 5000 });
  // Synchronous reads (X-S05): an auto-waiting assertion here would pass with a no-op appIdle.
  // The data lands ~800 ms after load; a read right after `goto` sees `loading…`.
  expect(await page.locator('#status').textContent()).toBe('loaded');
  expect(await page.locator('#rows li').count()).toBe(3);
});

// M1-S08: when appIdle times out, its error says what held the page open. A 10 s quiet
// window can never fit in a 500 ms timeout, so the timeout is certain, not timed.
test('busy-network: an appIdle timeout names the open stream and the ignored poll (M1-S08)', async ({ page, appIdle }) => {
  await page.goto('/busy-network');
  await expect(page.locator('#status')).toHaveText('loaded'); // the stream opened during load
  const error = await appIdle({ timeout: 500, quietMs: 10_000 }).then(() => null, (e: Error) => e);
  expect(error).toBeInstanceOf(errors.TimeoutError); // still Playwright's error, with more in it
  expect(error!.message).toMatch(/open streams[^\n]*EventSource \/events/);
  expect(error!.message).toMatch(/ignored[^\n]*\/api\/heartbeat/);
  expect(error!.message).toMatch(/pending fetch\/XHR: none/);
});

test('busy-network: idleDiagnostics(page) returns the same picture as data (M1-S08)', async ({ page, appIdle }) => {
  await page.goto('/busy-network');
  await appIdle({ timeout: 5000 }); // also applies the suite's ignore patterns to the page
  const d = await idleDiagnostics(page);
  expect(d).not.toBeNull();
  expect(d!.streams).toEqual([{ kind: 'EventSource', url: '/events' }]);
  expect(d!.pending).toEqual([]);
  expect(d!.ignore).toEqual(['/api/heartbeat']);
  expect(typeof d!.mutations).toBe('number');
  // A page that owns window.__playnium itself has no Playnium instrumentation to report on.
  await page.goto('/foreign-global?clobber=1');
  expect(await idleDiagnostics(page)).toBeNull();
});

// M1-S14: `playnium` is one object option, and Playwright replaces option objects instead of
// merging them. A describe that sets one unrelated key must keep the config's ignore pattern.
test.describe('options: a file-level playnium override', () => {
  test.use({ playnium: { explainStrictMode: false } });

  test('keeps the config appIdle.ignore', async ({ page, appIdle }) => {
    await page.goto('/busy-network');
    // The heartbeat polls every 300 ms, so 700 ms of quiet exists only if it is ignored.
    await appIdle({ timeout: 5000, quietMs: 700 });
    expect(await page.locator('#rows li').count()).toBe(3);
  });
});

test('busy-network: gotoReady falls back to appIdle on a framework-less page', async ({ page, gotoReady }) => {
  const detector = await gotoReady('/busy-network', { appIdle: { timeout: 5000 } });
  expect(detector).toBe('appIdle');
  expect(await page.locator('#status').textContent()).toBe('loaded');
  expect(await page.locator('#rows li').count()).toBe(3);
});

// M1-S13: an id such as #app or #root says where to look, not that a framework is there. Times
// are measured from the page's own load event, which is where gotoReady's wait starts.
const msSinceLoad = (page: Page) => page.evaluate(() =>
  performance.now() - (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming).loadEventEnd);
const gotoReadyNotes = (testInfo: { annotations: { type: string; description?: string }[] }) =>
  testInfo.annotations.filter((a) => a.type === 'playnium:gotoReady');

for (const id of ['app', 'root']) {
  test(`plain-app: gotoReady on a framework-less #${id} page returns 'appIdle' without the hydration wait (M1-S13)`, async ({ page, gotoReady }, testInfo) => {
    const detector = await gotoReady(`/plain-app?id=${id}`);
    const sinceLoad = await msSinceLoad(page);
    expect(detector).toBe('appIdle');
    expect(sinceLoad).toBeLessThan(250 + 1000); // P-9: quietMs + 1 s (was the full 10 s hydrationTimeout)
    expect(gotoReadyNotes(testInfo)).toEqual([]);
  });
}

for (const [fw, detector] of [['next', 'react'], ['nuxt', 'vue']] as const) {
  test(`fingerprint: a ${fw} page that never hydrates is waited for, then annotated (M1-S13)`, async ({ page, gotoReady }, testInfo) => {
    const result = await gotoReady(`/fingerprint?fw=${fw}`, { hydrationTimeout: 1500 });
    const sinceLoad = await msSinceLoad(page);
    expect(result).toBe('appIdle:after-hydration-timeout');
    expect(sinceLoad).toBeGreaterThanOrEqual(1500);
    const notes = gotoReadyNotes(testInfo);
    expect(notes).toHaveLength(1);
    expect(notes[0]!.description).toContain(`${detector}: no hydration within 1500 ms (fingerprint: `);
    expect(notes[0]!.description).not.toContain('/fingerprint'); // no URL: paths can carry tokens
  });

  test(`fingerprint: a ${fw} page that hydrates is reported as ${detector} (M1-S13)`, async ({ gotoReady }, testInfo) => {
    expect(await gotoReady(`/fingerprint?fw=${fw}&hydrate=1`)).toBe(`hydrated:${detector}`);
    expect(gotoReadyNotes(testInfo)).toEqual([]);
  });
}

// M1-S09: Angular SSR with hydration. Hydration comes as a dynamic import() after load, which
// appIdle does not see: only the ng-version + ngh fingerprint can hold gotoReady.
test('angular: gotoReady waits for ngh to go, returns hydrated:angular, and the next click works (M1-S09)', async ({ page, request, gotoReady }) => {
  const key = randomUUID();
  const loaded = page.waitForEvent('load');
  let returned = false;
  const ready = gotoReady(`/framework-shell?fw=angular&key=${key}`).finally(() => { returned = true; });
  ready.catch(() => {});
  await loaded;
  await page.evaluate(() => 0);
  expect(returned).toBe(false); // weak on its own: the detector name and the click below carry the proof
  await request.post(`/api/hydration/release?key=${key}`);
  expect(await ready).toBe('hydrated:angular');
  await page.getByRole('button', { name: 'Add item' }).click();
  expect(await page.locator('#items li').count()).toBe(1); // synchronous: the first click worked
});

// The cold review's case: the root hydrates at bootstrap, the routed page later. Its host
// keeps ngh until then, so gotoReady must still wait after the root is done. A root-only rule
// returns at the first release, and the click lands 300 ms before the route's module arrives.
test('angular: a routed page that hydrates after the root is waited for too (M1-S09)', async ({ page, request, gotoReady }) => {
  const key = randomUUID();
  const ready = gotoReady(`/framework-shell?fw=angular&route=1&key=${key}`);
  ready.catch(() => {});
  await request.post(`/api/hydration/release?key=${key}`);
  await page.waitForFunction(() => !document.querySelector('app-root')?.hasAttribute('ngh')); // the root has hydrated
  await request.post(`/api/hydration/release?key=${key}-route`);
  expect(await ready).toBe('hydrated:angular');
  await page.getByRole('button', { name: 'Add item' }).click();
  expect(await page.locator('#items li').count()).toBe(1); // synchronous: the routed page had hydrated
});

// Characterization, decision B: SvelteKit exposes no hydrated signal, so gotoReady claims none. This pins the
// documented limit: it returns 'appIdle' while hydration is still held back.
test('sveltekit: no detector — gotoReady returns appIdle and does not claim hydration (M1-S09)', async ({ page, request, gotoReady }) => {
  const key = randomUUID();
  expect(await gotoReady(`/framework-shell?fw=sveltekit&key=${key}`)).toBe('appIdle');
  expect(await page.evaluate(() => (window as unknown as { __hydrated?: boolean }).__hydrated ?? false)).toBe(false);
  await request.post(`/api/hydration/release?key=${key}`);
  await page.waitForFunction(() => (window as unknown as { __hydrated?: boolean }).__hydrated === true); // the page itself works
});

test('duplicates: scoped locator passes', async ({ page, gotoReady }) => {
  await gotoReady('/duplicates');
  // exact: true — otherwise 'Toolbar' substring-matches 'Mobile toolbar' as well.
  await page.getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('#saved')).toBeVisible();
});

// X-S05: an assertion inside a test.fail() case proves nothing, and the explainer only runs
// after a test has failed. So a nested Playwright run hits the violation, and this test reads
// the report it attached.
test('duplicates: the strict-mode explainer marks the off-canvas duplicate and recommends the one in view', async ({ baseURL }, testInfo) => {
  test.setTimeout(300_000); // longer than nestedRun's 240 s child timeout, so its output is never lost
  const { code, output, dir } = await nestedRun(testInfo, baseURL, `
import { test } from '@playnium/fixtures';
test('ambiguous Save', async ({ page }) => {
  await page.goto('/duplicates');
  await page.getByRole('button', { name: 'Save' }).click({ timeout: 1000 });
});
`, {}, { playniumReport: true });
  try {
    expect(code, output).toBe(1);
    type Result = { errors: Array<{ message?: string }>; attachments: Array<{ name: string; path?: string; body?: string }> };
    const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) as { suites: Array<{ specs: Array<{ tests: Array<{ results: Result[] }> }> }> };
    const result = report.suites[0]!.specs[0]!.tests[0]!.results[0]!;
    expect(result.errors[0]?.message).toContain('strict mode violation');
    const attachment = result.attachments.find((a) => a.name === 'playnium-strict-mode.md');
    expect(attachment, 'playnium-strict-mode.md attached').toBeDefined();
    const md = attachment!.path ? readFileSync(attachment!.path, 'utf8') : Buffer.from(attachment!.body ?? '', 'base64').toString('utf8');
    // Both candidates, each with its own section: the toolbar one in view, the drawer one not.
    const sections = md.split(/^## /m).filter((x) => x.startsWith('Candidate '));
    expect(sections).toHaveLength(2);
    const offCanvas = sections.filter((x) => x.includes('- in viewport: false'));
    const inView = sections.filter((x) => x.includes('- in viewport: true'));
    expect(offCanvas).toHaveLength(1);
    expect(inView).toHaveLength(1);
    expect(offCanvas[0]).toContain('Mobile toolbar');
    expect(inView[0]).not.toContain('Mobile toolbar');
    // The verdict says the other one is off-canvas and recommends the one in view, by the
    // locator its own section names.
    const inViewAka = /^Candidate \d+: `([^`]+)`/.exec(inView[0]!)?.[1];
    expect(inViewAka).toContain("name: 'Toolbar', exact: true");
    const verdict = md.slice(md.indexOf('## Verdict'));
    expect(verdict).toContain('only one is in the viewport — the other is off-canvas');
    expect(verdict).toContain(['```ts', `page.${inViewAka}`, '```'].join('\n'));
    expect(verdict).not.toContain('Mobile toolbar');
    // The Playnium report shows the explanation inline under the failed test (M4-S04).
    const html = readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8');
    expect(html).toContain('<summary>playnium-strict-mode.md</summary><pre>');
    expect(html).toContain('## Verdict');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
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

test('init script: a page the test opens itself with context.newPage() is instrumented too', async ({ context, page }) => {
  // M1-S15: the script is installed on the test's context, not through the `page` fixture.
  await page.goto('/');
  const second = await context.newPage();
  await second.goto('/long-poll');
  const version = (p: Page) => p.evaluate(() => (window as unknown as { __playnium?: { __v: number } }).__playnium?.__v ?? null);
  expect(await version(page)).toBe(1);
  expect(await version(second)).toBe(1);
  // And its requests are tracked: the long-poll it opened at load is held 30 s.
  expect(await pendingRequests(second)).toContain('/api/longpoll');
});

// A `context` override that builds its own context and never asks for Playnium's, the
// shape Playwright documents for extensions (`launchPersistentContext`). The `page` fixture
// must still be instrumented, or appIdle would return at once.
const ownContext = test.extend({
  context: async ({ browser, baseURL }, use) => {
    const context = await browser.newContext({ baseURL });
    await use(context);
    await context.close();
  },
});

ownContext('init script: a context override that bypasses Playnium\'s still gets an instrumented page', async ({ page }) => {
  await page.goto('/long-poll');
  expect(await page.evaluate(() => (window as unknown as { __playnium?: { __v: number } }).__playnium?.__v ?? null)).toBe(1);
  expect(await pendingRequests(page)).toContain('/api/longpoll');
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

test('long-poll: an ignore pattern also covers a request the page opened during load', async ({ page, appIdle }) => {
  await page.goto('/long-poll');
  // The long-poll started before appIdle could pass its patterns to the page.
  expect(await pendingRequests(page)).toContain('/api/longpoll');
  await appIdle({ ignore: ['/api/longpoll'], timeout: 2000 });
  // Synchronous: the data request (~800 ms) must already be done when appIdle returns.
  expect(await page.locator('#status').textContent()).toBe('loaded');
  expect(await pendingRequests(page)).toEqual([]);
});

test('long-poll: without the pattern the long-poll is pending work, so appIdle times out', async ({ page, appIdle }) => {
  await page.goto('/long-poll');
  await expect(appIdle({ timeout: 2000 })).rejects.toThrow(/Timeout 2000ms exceeded/);
  expect(await pendingRequests(page)).toEqual(['/api/longpoll']);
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
  // Returning at all is the point (the request never ends); the page is unchanged.
  expect(await page.locator('#status').textContent()).toBe('ready');
});

// A `__playnium` that exists *before* our init script can only come from an earlier init
// script. The fixture installs ours as the context is created, ahead of anything a test or
// a `context` override adds, so this test builds its own context and installs Playnium
// after the foreign script, through the no-fixture entry point.
test('foreign-global: a pre-existing window.__playnium gets one warning and no install', async ({ browser, baseURL }) => {
  const context = await browser.newContext({ baseURL });
  try {
    await context.addInitScript(() => { (window as unknown as { __playnium: object }).__playnium = {}; });
    const page = await context.newPage();
    await installPlaynium(page);
    const warnings: string[] = [];
    page.on('console', (m) => { if (m.type() === 'warning' && m.text().includes('[playnium]')) warnings.push(m.text()); });
    await page.goto('/foreign-global'); // holds a request open forever
    await appIdle(page, { timeout: 2000 });
    expect(warnings).toHaveLength(1);
    expect(await page.evaluate(() => Object.keys((window as unknown as { __playnium: object }).__playnium))).toEqual([]);
  } finally {
    await context.close();
  }
});

// --- authProvider (M1-S01): sign in once per worker through the API, reuse the session.

// Unique per worker process and per run, so the server's per-user login counter is ours alone.
const AUTH_USER = `eval-${process.pid}-${Date.now()}`;

// .playnium/auth as this worker found it, before its login (which runs in a test's setup):
// name -> mtime. Compared as a snapshot, not against the clock, so coarse mtimes cannot hide a write.
const AUTH_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '.playnium', 'auth');
const authDirSnapshot = (): Map<string, number> => {
  try { return new Map(readdirSync(AUTH_DIR).map((f) => [f, statSync(join(AUTH_DIR, f)).mtimeMs])); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map(); throw error; }
};
const AUTH_DIR_AT_START = authDirSnapshot();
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

  test('the session stays in memory: nothing is written under .playnium/auth (M1-S16)', async () => {
    // Nothing reads a session file yet, so writing one would only leave live cookies on
    // disk. The fast signal; scripts/check-eval.mjs checks the folder again after the whole
    // run, which also catches writes in teardown or from other workers.
    const written = [...authDirSnapshot()].filter(([f, mtime]) => AUTH_DIR_AT_START.get(f) !== mtime).map(([f]) => f);
    expect(written).toEqual([]);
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
      test.fail(`${n} of 2: fails during setup`, async ({ page }) => {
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

// --- Session expiry (M1-S02): the server ends the session mid-suite; Playnium signs in again
// once and reloads the page the test asked for. Each describe has its own user, so the
// expiry (per user on the demo server) never reaches another worker. Login counts are
// relative: with --repeat-each, repeats in one worker share the worker's session.
const signInAs = (user: string) => async ({ request }: { request: APIRequestContext }) => {
  await request.post('/api/login', { data: { user, password: 'demo-password' } });
};

test.describe('auth: a session that expires between two tests (M1-S02)', () => {
  test.describe.configure({ mode: 'serial' });
  const user = `${AUTH_USER}-expiry`;
  let loginsBefore = 0;
  test.use({ playnium: { auth: { login: signInAs(user) } } });

  test('1 of 2: is signed in; then the server ends the session', async ({ page, request }) => {
    await page.goto('/dashboard');
    await expect(page.locator('#user')).toHaveText(user);
    loginsBefore = await loginCount(request, user);
    const ended = (await (await request.post(`/api/_expire?user=${user}`)).json()) as { expired: number };
    expect(ended.expired).toBeGreaterThan(0);
  });

  test('2 of 2: signs in again once and gets the page it asked for', async ({ page, request }, testInfo) => {
    const response = await page.goto('/dashboard');
    // The test's own goto saw the expired session; the reload after the new login is what
    // its next (auto-waiting) assertion sees.
    expect(response?.status()).toBe(401);
    await expect(page.locator('#user')).toHaveText(user);
    // The README's advice (M1-S17): once the signed-in page shows, navigating again is safe.
    expect((await page.goto('/account'))?.status()).toBe(200);
    expect(await loginCount(request, user)).toBe(loginsBefore + 1);
    expect(testInfo.annotations.find((a) => a.type === 'playnium:auth')?.description).toContain('GET /dashboard → 401');
  });
});

test.describe('auth: an expired session that redirects to the sign-in page (M1-S02)', () => {
  const user = `${AUTH_USER}-redirect`;
  test.use({ playnium: { auth: { login: signInAs(user), expiry: { loginUrlPattern: /\/login(?:\?|$)/ } } } });

  test('loginUrlPattern: signs in again and reloads the page the redirect came from', async ({ page, request }) => {
    await page.goto('/account');
    await expect(page.locator('#user')).toHaveText(user);
    const before = await loginCount(request, user);
    await request.post(`/api/_expire?user=${user}`);
    await page.goto('/account'); // 302 to /login?next=%2Faccount
    await expect(page.locator('h1')).toHaveText('Account');
    await expect(page.locator('#user')).toHaveText(user);
    expect(new URL(page.url()).pathname).toBe('/account');
    expect(await loginCount(request, user)).toBe(before + 1);
  });
});

test.describe('auth: a 403 the test expects is not an expiry (M1-S02)', () => {
  const user = `${AUTH_USER}-forbidden`;
  test.use({ playnium: { auth: { login: signInAs(user) } } });

  test('one extra login proves it is the app\'s answer, and the test passes', async ({ page, request }, testInfo) => {
    const before = await loginCount(request, user); // the session exists: setup signed in
    const auth = (text: string) => () => testInfo.annotations.some((a) => a.type === 'playnium:auth' && a.description?.includes(text));
    expect((await page.goto('/forbidden'))?.status()).toBe(403);
    // A goto issued while Playnium's reload is in flight can be interrupted by it (M1-S17):
    // the test waits for the reload to finish, which is what the README tells users to do.
    await expect.poll(() => testInfo.annotations.some((a) => a.type === 'playnium:auth' && a.description === 'reloaded /forbidden')).toBe(true);
    // With the new session the page still says 403.
    expect((await page.goto('/forbidden'))?.status()).toBe(403);
    await expect(page.locator('h1')).toHaveText('Forbidden');
    await expect.poll(auth('not an expiry')).toBe(true);
    expect(await loginCount(request, user)).toBe(before + 1);
  });
});

test.describe('auth: a test that sets its own storageState never runs login (M1-S02 review)', () => {
  test.use({
    playnium: { auth: { login: async () => { throw new Error('this login must not run'); } } },
    storageState: { cookies: [], origins: [] },
  });

  test('a signed-out test passes even though login would throw', async ({ page }) => {
    expect((await page.goto('/dashboard'))?.status()).toBe(401);
  });
});

test('auth: a second expiry in the same test fails it with a clear message (M1-S02)', async ({ baseURL, request }, testInfo) => {
  test.setTimeout(300_000); // longer than nestedRun's 240 s child timeout, so its output is never lost
  const user = `${AUTH_USER}-twice-${testInfo.repeatEachIndex}`; // the child is a fresh process: a fresh count
  const { code, output, dir } = await nestedRun(testInfo, baseURL, `
import { test, expect } from '@playnium/fixtures';
test.use({ playnium: { auth: { login: async ({ request }) => { await request.post('/api/login', { data: { user: '${user}', password: 'demo-password' } }); } } } });
test('expires twice', async ({ page, request }) => {
  await page.goto('/dashboard');
  await request.post('/api/_expire?user=${user}');
  await page.goto('/dashboard');
  await expect(page.locator('#user')).toHaveText('${user}');
  await request.post('/api/_expire?user=${user}');
  await page.goto('/dashboard');
  await expect(page.locator('h1')).toHaveText('Not signed in');
});
`);
  try {
    expect(code, output).toBe(1);
    expect(output).toContain('[playnium] auth: the session for role "default" expired again (GET /dashboard → 401)');
    // One login, one re-login; the second expiry signs nobody in.
    expect(await loginCount(request, user)).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// --- TOTP (M1-S04): a two-factor account signs in through the API with a computed code.
// The demo server checks the code with its own HMAC code and the raw key bytes.
const DEMO_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';

// M1-S03: roles. Users named admin-… are admins on the demo server. Login counts are
// relative, as above: with --repeat-each, repeats in one worker share the worker's sessions.
const ROLES = { admin: { login: signInAs(`admin-${AUTH_USER}-roles`) }, user: { login: signInAs(`${AUTH_USER}-roles`) } };

test.describe('auth: roles, one per test (M1-S03)', () => {
  test.use({ playnium: { auth: { roles: ROLES, role: 'user' } } });

  test('the suite role is user: no admin panel', async ({ page }) => {
    expect((await page.goto('/dashboard'))?.status()).toBe(200);
    expect(await page.locator('#role').textContent()).toBe('user');
    expect(await page.locator('#admin-panel').count()).toBe(0);
  });

  test('authAs: a user and an admin in the same test', async ({ page, authAs }) => {
    const admin = await authAs('admin');
    expect(admin.context()).not.toBe(page.context());
    expect((await admin.goto('/dashboard'))?.status()).toBe(200);
    expect(await admin.locator('#role').textContent()).toBe('admin');
    expect(await admin.locator('#admin-panel').count()).toBe(1);
    // The extra page is instrumented like the test's own.
    expect(await admin.evaluate(() => (window as unknown as { __playnium?: { __v: number } }).__playnium?.__v)).toBe(1);
    expect((await page.goto('/dashboard'))?.status()).toBe(200);
    expect(await page.locator('#role').textContent()).toBe('user');
  });

  test('authAs rejects an unknown role, naming the known ones', async ({ authAs }) => {
    await expect(authAs('nope')).rejects.toThrow('[playnium] auth: unknown role "nope"; known roles: admin, user');
  });
});

test.describe('auth: a describe that picks the admin role (M1-S03)', () => {
  // A nested or separate test.use replaces the playnium value it is given (only the project's
  // use.playnium is merged in, M1-S14), so roles come along.
  test.use({ playnium: { auth: { roles: ROLES, role: 'admin' } } });

  test('an admin sees the admin panel', async ({ page }) => {
    expect((await page.goto('/dashboard'))?.status()).toBe(200);
    expect(await page.locator('#role').textContent()).toBe('admin');
    expect(await page.locator('#admin-panel').count()).toBe(1);
  });
});

test.describe('auth: an unknown role in test.use fails setup (M1-S03)', () => {
  test.describe.configure({ mode: 'serial' });
  const errors: Array<string | undefined> = [];

  test.describe('with role "admn"', () => {
    test.use({ playnium: { auth: { roles: ROLES, role: 'admn' } } });

    // Setup fails before the body runs: collected here, checked by the passing test below.
    test.afterEach(async ({}, testInfo) => { errors.push(testInfo.error?.message); });

    // Declared as test.fail(title, body): a test.fail() inside the body would never run.
    test.fail('setup fails before the body runs', async ({ page }) => {
      await page.goto('/dashboard');
    });
  });

  test('the setup error names the unknown role and lists the known ones', async () => {
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('[playnium] auth: unknown role "admn"; known roles: admin, user');
  });
});

test.describe('auth: a test that signs out does not sign out the next one (M1-S03)', () => {
  test.describe.configure({ mode: 'serial' });
  const user = `${AUTH_USER}-logout`;
  const admin = `admin-${AUTH_USER}-logout`;
  let before = { user: 0, admin: 0 };
  test.use({ playnium: { auth: { roles: { user: { login: signInAs(user) }, admin: { login: signInAs(admin) } }, role: 'user' } } });

  test('1 of 2: signs out', async ({ page, request, authAs }) => {
    await authAs('admin'); // the admin session exists in this worker too
    expect((await page.goto('/dashboard'))?.status()).toBe(200);
    before = { user: await loginCount(request, user), admin: await loginCount(request, admin) };
    expect((await page.request.post('/api/logout')).ok()).toBe(true);
    expect((await page.goto('/dashboard'))?.status()).toBe(401); // really signed out
  });

  test('2 of 2: starts signed in: one new login, for that role only', async ({ page, request, authAs }, testInfo) => {
    // The first navigation already works: no expired session, no sign-in again mid-test.
    expect((await page.goto('/dashboard'))?.status()).toBe(200);
    expect(await page.locator('#user').textContent()).toBe(user);
    expect(await loginCount(request, user)).toBe(before.user + 1);
    expect((await (await authAs('admin')).goto('/dashboard'))?.status()).toBe(200);
    expect(await loginCount(request, admin)).toBe(before.admin);
    expect(testInfo.annotations.filter((a) => a.type === 'playnium:auth')).toEqual([]);
  });
});

test.describe('auth: a two-factor account signs in with totp() (M1-S04)', () => {
  const user = `2fa-${AUTH_USER}`;
  test.use({
    playnium: {
      auth: {
        login: async ({ request }) => {
          await request.post('/api/login', { data: { user, password: 'demo-password', code: totp(DEMO_TOTP_SECRET) } });
        },
      },
    },
  });

  test('the session is signed in, and a wrong or missing code is still rejected', async ({ page, request }) => {
    // Server-rendered: 200 only with a valid session (synchronous check, X-S05).
    expect((await page.goto('/dashboard'))?.status()).toBe(200);
    expect(await page.locator('#user').textContent()).toBe(user);
    // The server really checks the code: without it, or with a wrong one, it says 401.
    expect((await request.post('/api/login', { data: { user, password: 'demo-password' } })).status()).toBe(401);
    expect((await request.post('/api/login', { data: { user, password: 'demo-password', code: 'abcdef' } })).status()).toBe(401);
  });
});

// --- workerIsolation (M1-S05): each worker gets its own tenant on the shared backend.

type Stats = { created: Record<string, number>; cleaned: Record<string, number> };
const stats = async (request: APIRequestContext) => (await (await request.get('/api/_stats')).json()) as Stats;

// Worker-scoped, so it sits at the top level of the file. The hooks only run in a worker
// whose tests ask for `isolation`. The demo answers 409 to a tenant that already exists,
// so two workers (or two repeats) getting the same id would fail right here.
test.use({
  playniumWorker: {
    isolation: {
      setup: async (isolation, request) => {
        await request.post('/api/tenants', { headers: { 'X-Tenant': isolation.tag }, failOnStatusCode: true });
      },
      teardown: async (isolation, request) => {
        await request.delete('/api/tenants', { headers: { 'X-Tenant': isolation.tag } });
      },
    },
  },
});

// The same steps as the naive case, with the worker's tag as the tenant. Four tests so
// that up to four workers run them side by side (`--workers=4`); with fewer workers they
// still pass, and what then keeps workers apart is the 409 in `setup` above.
for (const n of [1, 2, 3, 4]) {
  test(`isolation: test ${n} of 4 sees only the rows its own worker wrote`, async ({ isolation, request, playwright, baseURL }) => {
    const mine = { 'X-Tenant': isolation.tag };
    const otherWorker = await playwright.request.newContext({ baseURL }); // no tenant: the shared account
    await request.delete('/api/items', { headers: mine }); // safe: nobody else can be in this tenant
    await request.post('/api/items', { headers: mine, data: { name: isolation.prefix('a-1') } });
    await otherWorker.post('/api/items', { data: { name: 'b-1' } });
    await request.post('/api/items', { headers: mine, data: { name: isolation.prefix('a-2') } });
    const { items } = (await (await request.get('/api/items', { headers: mine })).json()) as { items: string[] };
    await otherWorker.dispose();
    expect(items).toEqual([isolation.prefix('a-1'), isolation.prefix('a-2')]);
  });
}

test.describe('isolation: one id per worker', () => {
  test.describe.configure({ mode: 'serial' }); // both tests in one worker
  let firstId: string | undefined;

  test('id starts with the worker index; tag and prefix derive from it', async ({ isolation }, testInfo) => {
    expect(isolation.id).toMatch(new RegExp(`^${testInfo.workerIndex}-[A-Za-z0-9_-]+$`));
    expect(isolation.tag).toBe(`pw-${isolation.id}`);
    expect(isolation.prefix('order')).toBe(`pw-${isolation.id}-order`);
    firstId = isolation.id;
  });

  test('the next test in the worker gets the same id, and setup ran once', async ({ isolation, request }) => {
    expect(isolation.id).toBe(firstId);
    const { created, cleaned } = await stats(request);
    expect(created[isolation.tag]).toBe(1);
    expect(cleaned[isolation.tag]).toBeUndefined(); // teardown waits for the worker to end
  });
});


test('isolation: teardown runs when a test in the worker fails', async ({ request, baseURL }, testInfo) => {
  // An expected failure does not end a worker, so this needs a real one: a nested
  // Playwright run whose first test fails. Playwright then discards that worker (teardown)
  // and starts another for the second test (its own setup and teardown).
  test.setTimeout(300_000); // two nested browser start-ups; seconds on CI, minutes on a slow machine
  const run = `nested-${process.pid}-${Date.now()}`;
  const { code, output, dir } = await nestedRun(testInfo, baseURL, `
import { test, expect } from '@playnium/fixtures';
test.use({
  playniumWorker: {
    isolation: {
      setup: async (isolation, request) => { await request.post('/api/tenants', { headers: { 'X-Tenant': isolation.tag }, failOnStatusCode: true }); },
      teardown: async (isolation, request) => { await request.delete('/api/tenants', { headers: { 'X-Tenant': isolation.tag } }); },
    },
  },
});
test('fails after its worker created a tenant', async ({ isolation }) => { expect(isolation.tag).toBe('deliberately wrong'); });
test('runs in the replacement worker', async ({ isolation }) => { expect(isolation.id).toBe('1-${run}'); });
`, { PLAYNIUM_RUN_ID: run });
  try {
    expect(code, output).toBe(1);
    expect(output).toContain('1 failed');
    expect(output).toContain('1 passed');
    const { created, cleaned } = await stats(request);
    for (const tag of [`pw-0-${run}`, `pw-1-${run}`]) {
      expect(created[tag], `setup for ${tag}`).toBe(1);
      expect(cleaned[tag], `teardown for ${tag}`).toBe(1);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// M1-S07: an assertion that had begun and not finished when its test ended was not awaited.
// The Playnium reporter sees it through Playwright's step events, for any `expect`, Playwright's
// own included. Default 'warn': listed in summary.json and the report, outcomes unchanged.
// 'error': the run fails. Nested runs: the result under test is the whole run's.
const UNAWAITED_SPEC = `
import { test, expect } from '@playwright/test';
test('poll not awaited', async () => {
  expect.poll(() => 1, { timeout: 60_000 }).toBe(2);
});
test('toPass not awaited', async () => {
  expect(() => { expect(1).toBe(2); }).toPass({ timeout: 60_000 });
});
test('everything awaited', async ({ page }) => {
  await page.setContent('<p id="x">x</p>');
  await expect(page.locator('#x')).toBeVisible();
  await expect.poll(() => 1).toBe(1);
});
test('an awaited assertion that fails', async () => {
  await expect.poll(() => 1, { timeout: 500 }).toBe(2);
});
`;
const lineOf = (spec: string, needle: string) => spec.split('\n').findIndex((l) => l.includes(needle)) + 1;
type Unawaited = { test: string; file: string; project: string; assertion: string; location: string };
const unawaitedIn = (dir: string): Unawaited[] => JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8')).unawaited;
const nestedStatuses = (dir: string): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const spec of JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')).suites[0].specs) out[spec.title] = spec.tests[0].results[0].status;
  return out;
};

test('unawaited (default warn): the reporter lists each assertion with its line; outcomes stay Playwright\'s (M1-S07)', async ({ baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const { output, dir } = await nestedRun(testInfo, baseURL, UNAWAITED_SPEC, {}, { playniumReport: true });
  try {
    expect(nestedStatuses(dir), output).toEqual({ 'poll not awaited': 'passed', 'toPass not awaited': 'passed', 'everything awaited': 'passed', 'an awaited assertion that fails': 'failed' });
    expect(unawaitedIn(dir)).toEqual([
      { test: 'poll not awaited', file: 'nested.spec.ts', project: '', assertion: 'Expect "poll toBe"', location: `nested.spec.ts:${lineOf(UNAWAITED_SPEC, 'expect.poll(() => 1, { timeout: 60_000 })')}` },
      { test: 'toPass not awaited', file: 'nested.spec.ts', project: '', assertion: 'Expect "toPass"', location: `nested.spec.ts:${lineOf(UNAWAITED_SPEC, '.toPass(')}` },
    ]);
    expect(readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8')).toContain('Assertions nobody awaited');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unawaited: \'error\' fails a run whose every test passed (M1-S07)', async ({ baseURL }, testInfo) => {
  test.setTimeout(300_000);
  const spec = `
import { test, expect } from '@playwright/test';
test('poll not awaited', async () => {
  expect.poll(() => 1, { timeout: 60_000 }).toBe(2);
});
`;
  const { code, output, dir } = await nestedRun(testInfo, baseURL, spec, {}, { playniumReport: { unawaited: 'error' } });
  try {
    expect(nestedStatuses(dir), output).toEqual({ 'poll not awaited': 'passed' });
    expect(code, output).toBe(1);
    expect(unawaitedIn(dir).map((u) => u.location)).toEqual([`nested.spec.ts:${lineOf(spec, 'expect.poll(')}`]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// M4-S02: quarantine. A test listed in .playnium/quarantine.json still runs (Playwright's own
// JSON report says it failed), but its failure is counted apart (totals.quarantined) and, by
// default, does not fail the run. Any other failure still does. Nested runs: the result under
// test is the whole run's exit code.
const QUARANTINE_SPEC = `
import { test, expect } from '@playwright/test';
test('known flaky: rounding', () => { expect(0.1 + 0.2).toBe(0.3); });
test('healthy', () => {});
`;
const QUARANTINE_FILE = { '.playnium/quarantine.json': JSON.stringify({ '::nested.spec.ts::known flaky: rounding': { since: '2026-12-01T00:00:00.000Z', reason: 'float rounding, PAY-123', owner: 'payments' } }) };
const quarantineFile = (...titles: string[]) => ({ '.playnium/quarantine.json': JSON.stringify(Object.fromEntries(titles.map((t) => [`::nested.spec.ts::${t}`, { since: '2026-12-01T00:00:00.000Z', reason: 'r' }]))) });
type QSummary = { infra: number; totals: { passed: number; failed: number; quarantined: number }; quarantine: { active: number; failed: string[] } };
const qSummary = (dir: string): QSummary => JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8'));

test.describe('quarantine (M4-S02)', () => {
  test('a run whose only failure is quarantined passes, and the test still ran', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const { code, output, dir } = await nestedRun(testInfo, baseURL, QUARANTINE_SPEC, {}, { playniumReport: true, files: QUARANTINE_FILE });
    try {
      expect(code, output).toBe(0);
      expect(nestedStatuses(dir)).toEqual({ 'known flaky: rounding': 'failed', healthy: 'passed' });
      const s = qSummary(dir);
      expect(s.totals).toMatchObject({ passed: 1, failed: 0, quarantined: 1 });
      expect(s.quarantine).toMatchObject({ active: 1, failed: ['::nested.spec.ts::known flaky: rounding'] });
      const html = readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8');
      expect(html).toContain('Quarantine');
      expect(html).toContain('float rounding, PAY-123');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a failure that is not quarantined still fails the run', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const spec = QUARANTINE_SPEC + `test('new regression', () => { expect(1).toBe(2); });
`;
    const { code, output, dir } = await nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true, files: QUARANTINE_FILE });
    try {
      expect(code, output).toBe(1);
      expect(qSummary(dir).totals).toMatchObject({ passed: 1, failed: 1, quarantined: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // Review BLOCK: a quarantined failure that stops other tests from running (a serial group, a
  // failed beforeAll, a setup project a project depends on) must not pass the run: those tests
  // never ran. Playwright's own didNotRun rule decides.
  test('a quarantined failure that kept other tests from running still fails the run', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const spec = `
import { test, expect } from '@playwright/test';
test.describe.serial('checkout', () => {
  test('known flaky: rounding', () => { expect(0.1 + 0.2).toBe(0.3); });
  test('pays', () => {});
});
`;
    const files = { '.playnium/quarantine.json': JSON.stringify({ '::nested.spec.ts::checkout › known flaky: rounding': { since: '2026-12-01T00:00:00.000Z', reason: 'r' } }) };
    const { code, output, dir } = await nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true, files });
    try {
      expect(code, output).toBe(1);
      expect(qSummary(dir).totals).toMatchObject({ failed: 0, quarantined: 1, skipped: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a quarantined test whose beforeAll failure skipped the rest of its group still fails the run', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const spec = `
import { test, expect } from '@playwright/test';
test.describe('cart', () => {
  test.beforeAll(() => { expect(0.1 + 0.2).toBe(0.3); });
  test('known flaky: totals', () => {});
  test('checks out', () => {});
});
`;
    // Playwright reports the beforeAll failure on the group's first test; the second never runs.
    const files = { '.playnium/quarantine.json': JSON.stringify({ '::nested.spec.ts::cart › known flaky: totals': { since: '2026-12-01T00:00:00.000Z', reason: 'r' } }) };
    const { code, output, dir } = await nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true, files });
    try {
      expect(code, output).toBe(1);
      expect(qSummary(dir).totals).toMatchObject({ failed: 0, quarantined: 1, skipped: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // M4-S11: an entry says the test is flaky, not that the machine may be broken. The nested runs
  // are independent, so they run side by side.
  test('a quarantined test whose browser never launched does not pass the run (M4-S11)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const spec = `
import { test, expect } from '@playwright/test';
test.use({ launchOptions: { executablePath: '/no-such-browser/chrome' } });
test('known flaky: opens the shop', async ({ page }) => { await page.goto('about:blank'); });
test('healthy', () => {});
`;
    const files = quarantineFile('known flaky: opens the shop', 'known flaky: rounding');
    const runs = await Promise.all([
      nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true, files }),
      nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true }),
      nestedRun(testInfo, baseURL, spec, {}, { playniumReport: { quarantine: { gate: false } }, files }),
      // Next to a real quarantined failure, which on its own would be excused.
      nestedRun(testInfo, baseURL, spec + `test('known flaky: rounding', () => { expect(0.1 + 0.2).toBe(0.3); });
`, {}, { playniumReport: true, files }),
    ]);
    try {
      const [gated, control, gateOff, mixed] = runs;
      expect(gated!.code, gated!.output).toBe(1);
      expect(gated!.output).toMatch(/quarantine does not excuse[\s\S]*known flaky: opens the shop[\s\S]*infrastructure failure/);
      expect(qSummary(gated!.dir)).toMatchObject({ totals: { failed: 0, quarantined: 1 }, infra: 1 });
      expect(readFileSync(join(gated!.dir, '.playnium', 'quarantine.json'), 'utf8')).toBe(files['.playnium/quarantine.json']);
      expect(control!.code, control!.output).toBe(1);
      expect(gateOff!.code, gateOff!.output).toBe(1);
      expect(gateOff!.output).not.toContain('quarantine does not excuse');
      expect(mixed!.code, mixed!.output).toBe(1);
      expect(qSummary(mixed!.dir)).toMatchObject({ totals: { failed: 0, quarantined: 2 }, infra: 1 });
    } finally {
      for (const { dir } of runs) rmSync(dir, { recursive: true, force: true });
    }
  });

  // M4-S12: Playwright reports a failed shared hook on one test of the group. An entry for that
  // test does not cover the hook. One nested run per case, side by side.
  const SHARED = {
    afterAll: `
test.describe('cart', () => {
  test.afterAll(() => { throw new Error('cart not deleted'); });
  test('adds an item', () => {});
  test('known flaky: totals', () => {});
});`,
    'afterAll behind a failed body': `
test.describe('cart', () => {
  test.afterAll(() => { throw new Error('cart not deleted'); });
  test('known flaky: totals', () => { expect(0.1 + 0.2).toBe(0.3); });
});`,
    // The group's only test, so nothing is left that "did not run".
    beforeAll: `
test.describe('cart', () => {
  test.beforeAll(() => { throw new Error('cart not created'); });
  test('known flaky: totals', () => {});
});`,
    'worker fixture teardown': `
const withTenant = test.extend<{}, { tenant: string }>({ tenant: [async ({}, use) => { await use('t1'); throw new Error('tenant not deleted'); }, { scope: 'worker' }] });
withTenant.describe('cart', () => {
  withTenant('known flaky: totals', ({ tenant }) => { expect(tenant).toBe('t2'); });
});`,
  };
  for (const [name, body] of Object.entries(SHARED)) {
    test(`a quarantined test does not excuse a failed shared hook: ${name} (M4-S12)`, async ({ baseURL }, testInfo) => {
      test.setTimeout(300_000);
      const files = quarantineFile('cart › known flaky: totals');
      const { code, output, dir } = await nestedRun(testInfo, baseURL, `import { test, expect } from '@playwright/test';${body}`, {}, { playniumReport: true, files });
      try {
        expect(code, output).toBe(1);
        expect(output).toMatch(/quarantine does not excuse[\s\S]*cart › known flaky: totals: shared hook failed/);
        expect(qSummary(dir).totals).toMatchObject({ failed: 0, quarantined: 1, skipped: 0 });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    });
  }

  test('a failed afterAll fails the run without an entry, and with the gate off (M4-S12, controls)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const spec = `import { test, expect } from '@playwright/test';${SHARED.afterAll}`;
    const runs = await Promise.all([
      nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true }),
      nestedRun(testInfo, baseURL, spec, {}, { playniumReport: { quarantine: { gate: false } }, files: quarantineFile('cart › known flaky: totals') }),
    ]);
    try {
      for (const { code, output } of runs) {
        expect(code, output).toBe(1);
        expect(output).not.toContain('quarantine does not excuse');
      }
    } finally {
      for (const { dir } of runs) rmSync(dir, { recursive: true, force: true });
    }
  });

  test('a quarantined test whose own beforeEach or afterEach fails is still excused (M4-S12)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const spec = `
import { test } from '@playwright/test';
test.describe('a', () => { test.beforeEach(() => { throw new Error('no cart yet'); }); test('known flaky', () => {}); });
test.describe('b', () => { test.afterEach(() => { throw new Error('cart busy'); }); test.afterAll(() => {}); test('known flaky', () => {}); });
`;
    const { code, output, dir } = await nestedRun(testInfo, baseURL, spec, {}, { playniumReport: true, files: quarantineFile('a › known flaky', 'b › known flaky') });
    try {
      expect(code, output).toBe(0);
      expect(qSummary(dir).totals).toMatchObject({ failed: 0, quarantined: 2 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  // M4-S13: one decision, the same in summary.json, the HTML report and the job summary.
  const outputs = async (testInfo: Parameters<typeof nestedRun>[0], baseURL: string | undefined, spec: string, playniumReport: Record<string, unknown>, files: Record<string, string> = {}, more: { config?: string; args?: string[] } = {}) => {
    const jobDir = mkdtempSync(join(tmpdir(), 'playnium-job-'));
    try {
      const { code, output, dir } = await nestedRun(testInfo, baseURL, spec, { GITHUB_STEP_SUMMARY: join(jobDir, 'job.md') }, { playniumReport, files, ...more });
      try {
        return {
          code, output,
          decision: JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8')).decision as unknown,
          html: readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8'),
          job: readFileSync(join(jobDir, 'job.md'), 'utf8'),
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    } finally {
      rmSync(jobDir, { recursive: true, force: true });
    }
  };
  const DROPPED_POLL = `
import { test, expect } from '@playwright/test';
test('drops a poll', async () => { void expect.poll(() => 1, { timeout: 60_000 }).toBe(2); });
`;

  test('a run that only an unawaited assertion fails says so in every output (M4-S13)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const [alone, excused] = await Promise.all([
      outputs(testInfo, baseURL, DROPPED_POLL, { unawaited: 'error' }),
      outputs(testInfo, baseURL, DROPPED_POLL + `test('known flaky: rounding', () => { expect(0.1 + 0.2).toBe(0.3); });
`, { unawaited: 'error' }, QUARANTINE_FILE),
    ]);
    for (const [run, inputStatus] of [[alone, 'passed'], [excused, 'failed']] as const) {
      expect(run.code, run.output).toBe(1);
      expect(run.decision).toEqual({ inputStatus, effectiveStatus: 'failed', reasons: ['unawaited_assertion'] });
      for (const text of [run.html, run.job]) {
        expect(text).toMatch(/Run failed[^\n]*1 assertion nobody awaited/);
        expect(text).not.toContain('No failures.');
        expect(text).not.toMatch(/Run passed|excused/);
      }
      expect(run.output).not.toContain('the run passes');
    }
  });

  test('infrastructure failures and quarantined failures are never "No failures." (M4-S13)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const [infra, quarantined] = await Promise.all([
      outputs(testInfo, baseURL, `
import { test } from '@playwright/test';
test.use({ launchOptions: { executablePath: '/no-such-browser/chrome' } });
test('opens the shop', async ({ page }) => { await page.goto('about:blank'); });
`, {}),
      outputs(testInfo, baseURL, QUARANTINE_SPEC, {}, QUARANTINE_FILE),
    ]);
    expect(infra.code, infra.output).toBe(1);
    expect(infra.decision).toEqual({ inputStatus: 'failed', effectiveStatus: 'failed', reasons: ['infrastructure_failure'] });
    expect(quarantined.code, quarantined.output).toBe(0);
    expect(quarantined.decision).toEqual({ inputStatus: 'failed', effectiveStatus: 'passed', reasons: ['quarantine_applied'] });
    for (const text of [infra.html, infra.job]) expect(text).toMatch(/Run failed[^\n]*1 infrastructure failure/);
    for (const text of [quarantined.html, quarantined.job]) expect(text).toMatch(/Run passed[^\n]*every failure is a quarantined test/);
    for (const text of [infra.html, infra.job, quarantined.html, quarantined.job]) expect(text).not.toContain('No failures.');
  });

  test('a web server that never starts: no pass rate, and both reports show the error (M4-S14)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const run = await outputs(testInfo, baseURL, QUARANTINE_SPEC, {}, { 'server.cjs': 'process.exit(7);' }, { config: `webServer: { command: 'node server.cjs', url: 'http://localhost:4399' },` });
    expect(run.code, run.output).toBe(1);
    expect(run.decision).toEqual({ inputStatus: 'failed', effectiveStatus: 'failed', reasons: ['global_error'] });
    for (const text of [run.html, run.job]) {
      expect(text).toContain('Run failed and no test ran: 1 error outside any test');
      expect(text).toMatch(/config\.webServer.*7/);
      expect(text).not.toContain('No failures.');
      expect(text).not.toContain('>100%<');
    }
    expect(run.html).toContain('<div class="meta">n/a</div>');
  });

  test('no matching tests, --pass-with-no-tests and a failing global setup keep the exit code and say no test ran (M4-S14)', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const token = 'abcdefghijklmnop0123456789';
    const [none, allowed, setup] = await Promise.all([
      outputs(testInfo, baseURL, QUARANTINE_SPEC, {}, {}, { args: ['-g', 'nothing has this title'] }),
      outputs(testInfo, baseURL, QUARANTINE_SPEC, {}, {}, { args: ['-g', 'nothing has this title', '--pass-with-no-tests'] }),
      outputs(testInfo, baseURL, QUARANTINE_SPEC, {}, { 'setup.ts': `export default () => { throw new Error('seed failed: Bearer ${token}'); };` }, { config: "globalSetup: './setup.ts'," }),
    ]);
    for (const [run, code, text, error] of [
      [none, 1, 'Run failed and no test ran: 1 error outside any test', /No tests found/],
      [allowed, 0, 'Run passed and no test ran', null],
      [setup, 1, 'Run failed and no test ran: 1 error outside any test', /seed failed/],
    ] as const) {
      expect(run.code, run.output).toBe(code);
      for (const out of [run.html, run.job]) {
        expect(out).toContain(text);
        if (error) expect(out).toMatch(error);
        else expect(out).not.toContain('outside any test');
        expect(out).not.toContain(token);
      }
      expect(run.html).toContain('<div class="meta">n/a</div>');
    }
  });

  test('quarantine: { gate: false } keeps Playwright\'s exit code and still splits the totals', async ({ baseURL }, testInfo) => {
    test.setTimeout(300_000);
    const { code, output, dir } = await nestedRun(testInfo, baseURL, QUARANTINE_SPEC, {}, { playniumReport: { quarantine: { gate: false } }, files: QUARANTINE_FILE });
    try {
      expect(code, output).toBe(1);
      expect(qSummary(dir).totals).toMatchObject({ passed: 1, failed: 0, quarantined: 1 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
