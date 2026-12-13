import { test as base, type BrowserContext, type Locator, type Page } from '@playwright/test';
import { PLAYNIUM_INIT_SCRIPT } from './initScript.js';
import { appIdle, pendingRequests, type AppIdleOptions } from './appIdle.js';
import { gotoReady, type GotoReadyOptions } from './gotoReady.js';
import { safeClick, type SafeClickOptions, type SafeClickResult } from './safeClick.js';
import {
  forgetWorkerSession, isWorkerSession, renewWorkerSession, requireRole, selectedRole, stillSignedIn, workerSession,
  type AuthOptions, type WorkerSessionArgs,
} from './auth.js';
import { watchSessionExpiry } from './authExpiry.js';
import { createIsolation, runId, type Isolation, type IsolationOptions } from './isolation.js';
import { dirname, join } from 'node:path';
import { attachStrictModeExplanationFromPages } from './strictMode.js';

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;
import { resolvePlayniumOptions } from './options.js';

export { PLAYNIUM_INIT_SCRIPT } from './initScript.js';
export { appIdle, pendingRequests, idleDiagnostics, APP_IDLE_DEFAULTS, type AppIdleOptions, type IdleDiagnostics } from './appIdle.js';
export { gotoReady, GOTO_READY_DEFAULTS, type GotoReadyOptions } from './gotoReady.js';
export { safeClick, SAFE_CLICK_DEFAULTS, type SafeClickOptions, type SafeClickResult } from './safeClick.js';
export type { AuthOptions, AuthRole } from './auth.js';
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
  /** Sign in once per worker and role through your login API and reuse the session in every test. */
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

// Contexts Playnium instrumented at creation: the `context` fixture's (explained in its
// teardown) and `authAs` contexts (not explained).
const ours = new WeakSet<BrowserContext>();

export interface PlayniumFixtures {
  playnium: PlayniumOptions;
  /** Wait until the app's own requests and DOM have settled. */
  appIdle: (options?: AppIdleOptions) => Promise<void>;
  /** Navigate and wait for the page to be interactive (hydrated). Returns the detector that fired. */
  gotoReady: (url: string, options?: GotoReadyOptions) => Promise<string>;
  /** Wait until something can handle the click, click once, and report what happened. Never re-clicks. */
  safeClick: (locator: Locator, options?: SafeClickOptions) => Promise<SafeClickResult>;
  /**
   * A page in a new context signed in as `role` (one of `playnium.auth.roles`), beside the
   * test's own page. Playnium closes it after the test (M1-S03).
   */
  authAs: (role: string) => Promise<Page>;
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
  // The test's role (M1-S03) picks the session; no role means the test starts signed out.
  storageState: async ({ storageState, playnium: raw, playwright, baseURL, ignoreHTTPSErrors }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    const role = selectedRole(playnium.auth); // throws on an unknown role, naming the known ones
    if (!role) { await use(storageState); return; }
    await use(await workerSession(sessionArgs(playnium.auth!, role, playwright, baseURL, ignoreHTTPSErrors, testInfo)));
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
    let held: { args: WorkerSessionArgs; session: StorageState } | undefined;
    const role = isWorkerSession(storageState) ? selectedRole(playnium.auth) : undefined;
    if (role) {
      const h = (held = { args: sessionArgs(playnium.auth!, role, playwright, baseURL, ignoreHTTPSErrors, testInfo), session: storageState as StorageState });
      expiry = watchSessionExpiry(context, {
        session: h.session, expiry: requireRole(playnium.auth, role).expiry, role, testInfo,
        // The sign-out check must judge the session this context holds, renewed or not.
        renew: async () => (h.session = await renewWorkerSession(h.args)),
      });
    }
    await use(context);
    const failure = await expiry?.stop();
    if (held) await forgetIfSignedOut(context, held.args, held.session, testInfo);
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

  // A second role in the same test (M1-S03). Asking for it launches the browser (it needs
  // `browser`); contexts are created only when it is called.
  authAs: async ({ browser, playnium: raw, playwright, baseURL, ignoreHTTPSErrors }, use, testInfo) => {
    const playnium = resolvePlayniumOptions(raw, testInfo);
    type Opened = { context: BrowserContext; args: WorkerSessionArgs; session: StorageState; stop?: () => Promise<Error | undefined> };
    const opened: Opened[] = [];
    let done = false;
    await use(async (role) => {
      if (done) throw new Error('[playnium] auth: authAs was called after the test ended; await it inside the test');
      const { expiry } = requireRole(playnium.auth, role);
      const args = sessionArgs(playnium.auth!, role, playwright, baseURL, ignoreHTTPSErrors, testInfo);
      const session = await workerSession(args);
      const context = await browser.newContext({ baseURL, ignoreHTTPSErrors, storageState: session });
      const entry: Opened = { context, args, session };
      opened.push(entry); // closed in teardown even if the steps below fail
      await context.addInitScript(PLAYNIUM_INIT_SCRIPT);
      ours.add(context);
      const watch = watchSessionExpiry(context, {
        session, expiry, role, testInfo,
        renew: async () => (entry.session = await renewWorkerSession(args)),
      });
      entry.stop = () => watch.stop();
      return context.newPage();
    });
    done = true;
    let failure: unknown;
    for (const entry of opened) {
      try {
        const stopped = await entry.stop?.(); // every watcher is stopped, even after a failure
        failure ??= stopped;
        await forgetIfSignedOut(entry.context, entry.args, entry.session, testInfo);
      } catch (error) {
        failure ??= error;
      } finally {
        await entry.context.close().catch(() => {});
      }
    }
    if (failure) throw failure;
  },
});

export { expect } from '@playwright/test';

function sessionArgs(
  auth: AuthOptions, role: string, playwright: { request: WorkerSessionArgs['request'] }, baseURL: string | undefined,
  ignoreHTTPSErrors: boolean | undefined, testInfo: { config: { configFile?: string; rootDir: string } },
): WorkerSessionArgs {
  const { configFile, rootDir } = testInfo.config;
  return { auth, role, request: playwright.request, dir: join(configFile ? dirname(configFile) : rootDir, '.playnium', 'auth'), baseURL, ignoreHTTPSErrors };
}

/**
 * A test that signed out (M1-S03) leaves the role's session dead on the server. If the
 * context no longer holds the role's session cookies, forget that session so the role's next
 * test signs in again; other roles keep theirs. The cookies are compared, never logged.
 */
async function forgetIfSignedOut(
  context: BrowserContext, args: WorkerSessionArgs, session: StorageState, testInfo: { annotations: { type: string; description?: string }[] },
): Promise<void> {
  const cookies = await context.cookies().catch(() => undefined); // a context closed by the test
  if (!cookies || stillSignedIn(session, cookies)) return;
  // Only if this context's session is still the role's: one another context renewed is left alone.
  if (forgetWorkerSession(args, session)) {
    testInfo.annotations.push({
      type: 'playnium:auth',
      description: `a session cookie of role "${args.role}" was cleared in this test (signed out); the role's next test signs in again`,
    });
  }
}

/** Install Playnium instrumentation on a page you manage yourself (no fixture). */
export async function installPlaynium(page: Page): Promise<void> {
  await page.context().addInitScript(PLAYNIUM_INIT_SCRIPT);
}
