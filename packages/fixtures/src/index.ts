import { test as base, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { PLAYNIUM_INIT_SCRIPT } from './initScript.js';
import { appIdle, pendingRequests, type AppIdleOptions } from './appIdle.js';
import { gotoReady, type GotoReadyOptions } from './gotoReady.js';
import { safeClick, type SafeClickOptions, type SafeClickResult } from './safeClick.js';
import { DEFAULT_ROLE, isWorkerSession, renewWorkerSession, workerSession, type AuthOptions, type WorkerSessionArgs } from './auth.js';
import { watchSessionExpiry } from './authExpiry.js';
import { createIsolation, runId, type Isolation, type IsolationOptions } from './isolation.js';
import { dirname, join } from 'node:path';
import { attachStrictModeExplanationFromPages } from './strictMode.js';
import { resolvePlayniumOptions } from './options.js';

export { PLAYNIUM_INIT_SCRIPT } from './initScript.js';
export { appIdle, pendingRequests, idleDiagnostics, APP_IDLE_DEFAULTS, type AppIdleOptions, type IdleDiagnostics } from './appIdle.js';
export { gotoReady, GOTO_READY_DEFAULTS, type GotoReadyOptions } from './gotoReady.js';
export { safeClick, SAFE_CLICK_DEFAULTS, type SafeClickOptions, type SafeClickResult } from './safeClick.js';
export type { AuthOptions } from './auth.js';
export { totp, type TotpOptions } from './totp.js';
export type { Isolation, IsolationOptions } from './isolation.js';
export { explainStrictModeError, renderStrictReport, attachStrictModeExplanation, type StrictCandidate } from './strictMode.js';

/**
 * Options settable via `test.use({ playnium: {...} })`. A file-level value is deep-merged
 * over the project's (M1-S14): keys it does not set keep the suite's value.
 */
export interface PlayniumOptions {
  appIdle?: AppIdleOptions;
  gotoReady?: GotoReadyOptions;
  safeClick?: SafeClickOptions;
  /** Sign in once per worker through your login API and reuse the session in every test. */
  auth?: AuthOptions;
  /** Attach a strict-mode explanation on failure. Default true. */
  explainStrictMode?: boolean;
}

/**
 * Worker-scoped options: set them in the config or with a top-level `test.use()` in a
 * file. They are separate from `playnium` because Playwright cannot hand a per-test option
 * to a fixture that lives for the whole worker.
 */
export interface PlayniumWorkerOptions {
  isolation?: IsolationOptions;
}

interface PlayniumWorkerFixtures {
  playniumWorker: PlayniumWorkerOptions;
  /** This worker's own namespace for backend data, with optional setup and teardown hooks. */
  isolation: Isolation;
}

// Contexts that went through Playnium's `context` fixture: instrumented at creation, and
// explained in its teardown.
const ours = new WeakSet<BrowserContext>();

export interface PlayniumFixtures {
  playnium: PlayniumOptions;
  /** Wait until the app's own requests and DOM have settled. */
  appIdle: (options?: AppIdleOptions) => Promise<void>;
  /** Navigate and wait for the page to be interactive (hydrated). Returns the detector that fired. */
  gotoReady: (url: string, options?: GotoReadyOptions) => Promise<string>;
  /** Wait until something can handle the click, click once, and report what happened. Never re-clicks. */
  safeClick: (locator: Locator, options?: SafeClickOptions) => Promise<SafeClickResult>;
}

/**
 * Drop-in `test` with Playnium readiness fixtures.
 *
 *   import { test, expect } from '@playnium/fixtures';
 *   test('checkout', async ({ page, gotoReady, safeClick, appIdle }) => { ... });
 */
export const test = base.extend<PlayniumFixtures, PlayniumWorkerFixtures>({
  playnium: [{}, { option: true }],
  playniumWorker: [{}, { option: true, scope: 'worker' }],

  isolation: [
    async ({ playniumWorker, playwright }, use, workerInfo) => {
      const isolation = createIsolation(workerInfo.workerIndex, runId());
      const hooks = playniumWorker.isolation;
      if (!hooks?.setup && !hooks?.teardown) { await use(isolation); return; }
      // A worker fixture cannot see per-test options, so the hooks' request context takes
      // its base URL from the project, not from a `test.use({ baseURL })` in a file.
      // With `webServer.port` and no explicit baseURL, Playwright publishes the URL only
      // through this environment variable, which is also where its own `baseURL` option reads it.
      const { ignoreHTTPSErrors } = workerInfo.project.use;
      const baseURL = workerInfo.project.use.baseURL ?? process.env.PLAYWRIGHT_TEST_BASE_URL;
      const request = await playwright.request.newContext({ baseURL, ignoreHTTPSErrors });
      let setupFailed = false;
      try {
        try { await hooks.setup?.(isolation, request); } catch (error) { setupFailed = true; throw error; }
        await use(isolation);
      } finally {
        // Also after a setup that threw: it may have created half of what teardown removes.
        try {
          await hooks.teardown?.(isolation, request);
        } catch (error) {
          // The setup error is the cause; a teardown that then finds nothing to delete must not replace it.
          if (!setupFailed) throw error;
        } finally {
          await request.dispose();
        }
      }
    },
    { scope: 'worker' },
  ],

  // Playwright's documented way to hand a signed-in state to the built-in `context`:
  // override the `storageState` option. A `storageState` set in the config is replaced
  // while `playnium.auth` is set; one set with `test.use()` in a file still wins.
  storageState: async ({ storageState, playnium: raw, playwright, baseURL, ignoreHTTPSErrors }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    if (!playnium.auth?.login) { await use(storageState); return; }
    await use(await workerSession(sessionArgs(playnium.auth, playwright, baseURL, ignoreHTTPSErrors, testInfo)));
  },

  // Instrumentation and the explainer hang off the built-in `context`, not an auto fixture,
  // so a test that never asks for a page (API-only) never launches a browser (M1-S15).
  // Playwright's `page` comes from this context, as do pages from `context.newPage()`.
  // The pages are still open in this teardown: Playwright closes them with the context.
  context: async ({ context, playnium: raw, storageState, playwright, baseURL, ignoreHTTPSErrors }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    await context.addInitScript(PLAYNIUM_INIT_SCRIPT);
    ours.add(context);
    // Re-login on expiry (M1-S02) only for a context that starts from a Playnium session. A
    // test that set its own storageState with test.use() keeps it untouched, and no login runs.
    let expiry: ReturnType<typeof watchSessionExpiry> | undefined;
    if (playnium.auth?.login && isWorkerSession(storageState)) {
      const args = sessionArgs(playnium.auth, playwright, baseURL, ignoreHTTPSErrors, testInfo);
      expiry = watchSessionExpiry(context, {
        session: storageState, renew: () => renewWorkerSession(args), expiry: playnium.auth.expiry, role: DEFAULT_ROLE, testInfo,
      });
    }
    await use(context);
    const failure = await expiry?.stop();
    if (playnium.explainStrictMode !== false) await attachStrictModeExplanationFromPages(context.pages(), testInfo);
    if (failure) throw failure;
  },

  // A user's `context` override that builds its own context and never asks for the
  // previous one (a persistent context for an extension, say) bypasses the override above.
  // The `page` fixture's context is then not ours: instrument it and explain here instead.
  page: async ({ page, playnium: raw }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    const context = page.context();
    if (ours.has(context)) { await use(page); return; }
    // The page exists already; like any init script, ours applies from its next navigation.
    await context.addInitScript(PLAYNIUM_INIT_SCRIPT);
    await use(page);
    if (playnium.explainStrictMode !== false) {
      await attachStrictModeExplanationFromPages([page, ...context.pages().filter((p) => p !== page)], testInfo);
    }
  },

  appIdle: async ({ page, playnium: raw }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    await use((options) => appIdle(page, { ...playnium.appIdle, ...options }));
  },

  gotoReady: async ({ page, playnium: raw }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    // The appIdle fallback must honor the suite's `playnium.appIdle` defaults (e.g. `ignore`
    // patterns), exactly as the `appIdle` fixture does; a per-call `appIdle` only overrides
    // the keys it sets. A shallow merge here would silently drop them.
    await use((url, options) =>
      gotoReady(page, url, {
        ...playnium.gotoReady,
        ...options,
        appIdle: { ...playnium.appIdle, ...playnium.gotoReady?.appIdle, ...options?.appIdle },
      }),
    );
  },

  safeClick: async ({ playnium: raw }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    await use((locator, options) => safeClick(locator, { ...playnium.safeClick, ...options }));
  },
});

export { expect } from '@playwright/test';

function sessionArgs(
  auth: AuthOptions, playwright: { request: WorkerSessionArgs['request'] }, baseURL: string | undefined,
  ignoreHTTPSErrors: boolean | undefined, testInfo: { config: { configFile?: string; rootDir: string } },
): WorkerSessionArgs {
  const { configFile, rootDir } = testInfo.config;
  return { auth, request: playwright.request, dir: join(configFile ? dirname(configFile) : rootDir, '.playnium', 'auth'), baseURL, ignoreHTTPSErrors };
}

/** Install Playnium instrumentation on a page you manage yourself (no fixture). */
export async function installPlaynium(page: Page): Promise<void> {
  await page.context().addInitScript(PLAYNIUM_INIT_SCRIPT);
}
