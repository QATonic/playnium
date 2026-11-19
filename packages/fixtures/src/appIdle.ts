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
  /**
   * URL patterns (RegExp sources) to ignore, e.g. analytics or heartbeats. Matched against
   * the URL with its query string and fragment removed.
   */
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
      const p = (window as unknown as { __playnium?: { __v?: unknown; setIgnore(p: string[]): void; setLongLived(ms: number): void } }).__playnium;
      // `__v !== 1`: something else owns the name (the init script declined to install,
      // or page code overwrote it). Its shape is unknown, so it is never called.
      if (!p || p.__v !== 1) return;
      p.setIgnore(ignore);
      p.setLongLived(longLivedMs);
    },
    { ignore: opts.ignore, longLivedMs: opts.longLivedMs },
  );

  await page.waitForFunction(
    ({ quietMs, waitForDom }) => {
      const w = window as unknown as { __playnium?: { __v?: unknown; pending(): string[]; quietFor(): number } };
      const p = w.__playnium;
      // Instrumentation missing (e.g. about:blank) or not ours — do not block.
      if (!p || p.__v !== 1) return true;
      if (p.pending().length > 0) return false;
      return waitForDom ? p.quietFor() >= quietMs : true;
    },
    { quietMs: opts.quietMs, waitForDom: opts.waitForDom },
    { timeout: opts.timeout, polling: 50 },
  );
}

/**
 * Returns the URLs the page still considers in-flight, without query strings or
 * fragments. Useful in failure messages.
 */
export async function pendingRequests(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const p = (window as unknown as { __playnium?: { __v?: unknown; pending(): string[] } }).__playnium;
    return p && p.__v === 1 ? p.pending() : [];
  });
}
