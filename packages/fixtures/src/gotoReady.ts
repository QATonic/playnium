import { errors, test, type Page } from '@playwright/test';
import { appIdle, type AppIdleOptions } from './appIdle.js';
import { FRAMEWORK_STATE } from './frameworkState.js';

/**
 * `gotoReady` — `page.goto` that returns when the page is *interactive*, not
 * merely painted.
 *
 * Why: SSR frameworks render enabled buttons before listeners attach. Playwright
 * sees an actionable element and clicks it; nothing happens. Playwright's own docs
 * call this out under "Hydration". There is no DOM signal for "listeners attached",
 * so we detect the frameworks that leave fingerprints and offer an explicit contract
 * for everything else.
 *
 * Detection order:
 *   1. `readySignal` option (selector or page function) — the explicit contract
 *   2. `[data-playnium-ready]` / `[data-hydrated="true"]` on <html> or <body>
 *   3. Angular: every `ng-version` root created (`__ngContext__`) and no `[ngh]` host left
 *   4. React / Next: a DOM node under a mount point carries a `__reactFiber$*` key
 *   5. Vue / Nuxt: a mount point has `__vue_app__`; nuxt-delay-hydration promise resolved
 *   6. Fallback: `appIdle` quiet window
 *
 * A framework counts as present only on a fingerprint (`frameworkState.ts`), never on an
 * element id. With no fingerprint the page gets `appIdle` right away; only a page that shows
 * one is waited on for up to `hydrationTimeout`, and running out of it adds a
 * `playnium:gotoReady` annotation to the test (M1-S13).
 */
export interface GotoReadyOptions {
  /** Explicit readiness: a selector that must be visible, or a page-side predicate. */
  readySignal?: string | (() => boolean);
  /** Max time (ms) to wait for hydration. Default 10000. */
  hydrationTimeout?: number;
  /** Passed through to the appIdle fallback. */
  appIdle?: AppIdleOptions;
  /** Playwright goto options. */
  waitUntil?: 'load' | 'domcontentloaded' | 'commit';
}

export const GOTO_READY_DEFAULTS = {
  hydrationTimeout: 10_000,
  waitUntil: 'load' as const,
};

type FrameworkState =
  | { status: 'ready'; detector: string }
  | { status: 'waiting'; detector: string; fingerprint: string }
  | { status: 'none' };

// Page-side expressions over the shared rule. Strings, so the rule ships as one source that
// the unit tests also load; Playwright evaluates them in the page. Both are compile-time
// constants: nothing known only at runtime (a URL, an option) may ever be interpolated here.
const STATE = `(${FRAMEWORK_STATE})(document, window)`;
const SETTLED = `(function () { var s = ${STATE}; return s.status === 'waiting' ? false : s; })()`;

export async function gotoReady(page: Page, url: string, options: GotoReadyOptions = {}): Promise<string> {
  const opts = { ...GOTO_READY_DEFAULTS, ...options };
  await page.goto(url, { waitUntil: opts.waitUntil });

  if (typeof opts.readySignal === 'string') {
    await page.locator(opts.readySignal).first().waitFor({ state: 'visible', timeout: opts.hydrationTimeout });
    return 'readySignal:selector';
  }
  if (typeof opts.readySignal === 'function') {
    await page.waitForFunction(opts.readySignal, undefined, { timeout: opts.hydrationTimeout });
    return 'readySignal:function';
  }

  const started = Date.now();
  // Resolves once hydration is done or there is nothing to wait for. Only this wait falls
  // into the fallback: an appIdle timeout below still fails the call, as before. Running out
  // of time is 'timeout'; anything else (the page navigated or closed mid-wait) is 'gone',
  // which falls back the same way but claims nothing about hydration.
  const settled = (timeout: number): Promise<FrameworkState | 'timeout' | 'gone'> =>
    page
      .waitForFunction(SETTLED, undefined, { timeout, polling: 50 })
      .then((h) => h.jsonValue() as Promise<FrameworkState>)
      .catch((error: unknown) => (error instanceof errors.TimeoutError ? 'timeout' as const : 'gone' as const));

  let state = await settled(opts.hydrationTimeout);
  if (typeof state !== 'string' && state.status === 'none') {
    await appIdle(page, opts.appIdle);
    // With waitUntil 'commit' the markup may not have been there at the first look: check
    // once more now that the page is quiet, and wait out the rest only if a fingerprint showed
    // up. A client-side redirect right after load can destroy the context under this read;
    // that page has nothing to wait for, as before this check existed.
    state = (await page.evaluate(STATE).catch(() => ({ status: 'none' }))) as FrameworkState;
    if (state.status === 'waiting') state = await settled(Math.max(1, opts.hydrationTimeout - (Date.now() - started)));
    if (typeof state !== 'string' && state.status === 'none') return 'appIdle';
  }
  if (typeof state === 'string') {
    // Waited the whole hydrationTimeout on a framework that never hydrated: say so in the test
    // report rather than falling back silently.
    if (state === 'timeout') await annotateFallback(page, opts.hydrationTimeout);
    await appIdle(page, opts.appIdle);
    return 'appIdle:after-hydration-timeout';
  }
  return `hydrated:${state.detector}`;
}

async function annotateFallback(page: Page, hydrationTimeout: number): Promise<void> {
  const state = (await page.evaluate(STATE).catch(() => null)) as FrameworkState | null;
  const detector = state && state.status === 'waiting' ? state.detector : 'hydration';
  const fingerprint = state && state.status === 'waiting' ? ` (fingerprint: ${state.fingerprint})` : '';
  try {
    // No URL: query strings and paths (/reset/<token>, magic links) carry secrets often
    // enough that annotations, which reports and CI artifacts keep, never get one.
    test.info().annotations.push({
      type: 'playnium:gotoReady',
      description: `${detector}: no hydration within ${hydrationTimeout} ms${fingerprint}; fell back to appIdle`,
    });
  } catch {
    // Called outside a running test (a script, a global setup): nothing to annotate.
  }
}
