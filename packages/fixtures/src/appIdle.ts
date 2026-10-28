import type { Page } from '@playwright/test';

/**
 * `appIdle` — wait until the *application's own* requests are done.
 *
 * Why: `waitForLoadState('networkidle')` never settles on apps with websockets,
 * SSE, polling, or analytics beacons, so it times out instead of helping.
 * `appIdle` only counts fetch/XHR issued by the page, ignores patterns you mark
 * as background, and treats anything open longer than `longLivedMs` as a
 * streaming connection rather than pending work.
 */
export interface AppIdleOptions {
  /** How long (ms) the app must stay quiet (no pending requests, no mutations). Default 250. */
  quietMs?: number;
  /** Hard timeout (ms). Default 15000. */
  timeout?: number;
  /** URL patterns (RegExp sources) to ignore, e.g. analytics or heartbeats. */
  ignore?: string[];
  /** Requests open longer than this (ms) are treated as background streams. Default 15000. */
  longLivedMs?: number;
  /** Also require DOM mutations to settle. Default true. */
  waitForDom?: boolean;
}

export const APP_IDLE_DEFAULTS: Required<AppIdleOptions> = {
  quietMs: 250,
  timeout: 15_000,
  ignore: [],
  longLivedMs: 15_000,
  waitForDom: true,
};

export async function appIdle(page: Page, options: AppIdleOptions = {}): Promise<void> {
  const opts = { ...APP_IDLE_DEFAULTS, ...options };
  await page.evaluate(
    ({ ignore, longLivedMs }) => {
      const w = window as unknown as { __playnium?: { setIgnore(p: string[]): void; setLongLived(ms: number): void } };
      w.__playnium?.setIgnore(ignore);
      w.__playnium?.setLongLived(longLivedMs);
    },
    { ignore: opts.ignore, longLivedMs: opts.longLivedMs },
  );

  await page.waitForFunction(
    ({ quietMs, waitForDom }) => {
      const w = window as unknown as { __playnium?: { pending(): string[]; quietFor(): number } };
      const p = w.__playnium;
      if (!p) return true; // instrumentation missing (e.g. about:blank) — do not block
      if (p.pending().length > 0) return false;
      return waitForDom ? p.quietFor() >= quietMs : true;
    },
    { quietMs: opts.quietMs, waitForDom: opts.waitForDom },
    { timeout: opts.timeout, polling: 50 },
  );
}

/** Returns the URLs the page still considers in-flight. Useful in failure messages. */
export async function pendingRequests(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as { __playnium?: { pending(): string[] } };
    return w.__playnium?.pending() ?? [];
  });
}
