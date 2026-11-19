import { test as base, type Locator, type Page } from '@playwright/test';
import { PLAYNIUM_INIT_SCRIPT } from './initScript.js';
import { appIdle, pendingRequests, type AppIdleOptions } from './appIdle.js';
import { gotoReady, type GotoReadyOptions } from './gotoReady.js';
import { safeClick, type SafeClickOptions, type SafeClickResult } from './safeClick.js';
import { workerSession, type AuthOptions } from './auth.js';
import { dirname, join } from 'node:path';
import { attachStrictModeExplanation, explainStrictModeError, renderStrictReport } from './strictMode.js';

export { PLAYNIUM_INIT_SCRIPT } from './initScript.js';
export { appIdle, pendingRequests, APP_IDLE_DEFAULTS, type AppIdleOptions } from './appIdle.js';
export { gotoReady, GOTO_READY_DEFAULTS, type GotoReadyOptions } from './gotoReady.js';
export { safeClick, SAFE_CLICK_DEFAULTS, type SafeClickOptions, type SafeClickResult } from './safeClick.js';
export type { AuthOptions } from './auth.js';
export { explainStrictModeError, renderStrictReport, attachStrictModeExplanation, type StrictCandidate } from './strictMode.js';

/** Options settable via `test.use({ playnium: {...} })`. */
export interface PlayniumOptions {
  appIdle?: AppIdleOptions;
  gotoReady?: GotoReadyOptions;
  safeClick?: SafeClickOptions;
  /** Sign in once per worker through your login API and reuse the session in every test. */
  auth?: AuthOptions;
  /** Attach a strict-mode explanation on failure. Default true. */
  explainStrictMode?: boolean;
}

export interface PlayniumFixtures {
  playnium: PlayniumOptions;
  /** Wait until the app's own requests and DOM have settled. */
  appIdle: (options?: AppIdleOptions) => Promise<void>;
  /** Navigate and wait for the page to be interactive (hydrated). Returns the detector that fired. */
  gotoReady: (url: string, options?: GotoReadyOptions) => Promise<string>;
  /** Click and verify the page reacted; retries dead clicks. */
  safeClick: (locator: Locator, options?: SafeClickOptions) => Promise<SafeClickResult>;
  /** Internal: installs instrumentation and the strict-mode explainer. */
  _playniumAuto: void;
}

/**
 * Drop-in `test` with Playnium readiness fixtures.
 *
 *   import { test, expect } from '@playnium/fixtures';
 *   test('checkout', async ({ page, gotoReady, safeClick, appIdle }) => { ... });
 */
export const test = base.extend<PlayniumFixtures>({
  playnium: [{}, { option: true }],

  // Playwright's documented way to hand a signed-in state to the built-in `context`:
  // override the `storageState` option. A `storageState` set in the config is replaced
  // while `playnium.auth` is set; one set with `test.use()` in a file still wins.
  storageState: async ({ storageState, playnium, playwright, baseURL, ignoreHTTPSErrors }, use, testInfo) => {
    if (!playnium.auth?.login) { await use(storageState); return; }
    const { configFile, rootDir } = testInfo.config;
    await use(await workerSession({
      auth: playnium.auth,
      request: playwright.request,
      dir: join(configFile ? dirname(configFile) : rootDir, '.playnium', 'auth'),
      baseURL,
      ignoreHTTPSErrors,
    }));
  },

  _playniumAuto: [
    async ({ context, page, playnium }, use, testInfo) => {
      await context.addInitScript(PLAYNIUM_INIT_SCRIPT);
      await use();
      if (playnium.explainStrictMode !== false) await attachStrictModeExplanation(page, testInfo);
    },
    { auto: true },
  ],

  appIdle: async ({ page, playnium }, use) => {
    await use((options) => appIdle(page, { ...playnium.appIdle, ...options }));
  },

  gotoReady: async ({ page, playnium }, use) => {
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

  safeClick: async ({ playnium }, use) => {
    await use((locator, options) => safeClick(locator, { ...playnium.safeClick, ...options }));
  },
});

export { expect } from '@playwright/test';

/** Install Playnium instrumentation on a page you manage yourself (no fixture). */
export async function installPlaynium(page: Page): Promise<void> {
  await page.context().addInitScript(PLAYNIUM_INIT_SCRIPT);
}
