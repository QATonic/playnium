import { errors, type Page } from '@playwright/test';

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

  try {
    await waitIdle(page, opts);
  } catch (error) {
    // A timeout says what held the page open (M1-S08). Playwright's own TimeoutError is
    // kept (same class, same stack), only its message gains the diagnostics.
    if (error instanceof errors.TimeoutError) {
      const d = await idleDiagnostics(page, { quietMs: opts.quietMs }).catch(() => null);
      if (d) appendToMessage(error, renderIdleDiagnostics(d, opts.quietMs));
    }
    throw error;
  }
}

function waitIdle(page: Page, opts: Required<AppIdleOptions>): Promise<unknown> {
  return page.waitForFunction(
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

/** What `appIdle` sees on a page: the picture its timeout message describes. */
export interface IdleDiagnostics {
  /** fetch/XHR it waits on (no query strings). */
  pending: string[];
  /** fetch/XHR open longer than `longLivedMs`: treated as streams, not waited on. */
  longLived: string[];
  /** Open EventSource and WebSocket connections: counted, never waited on. */
  streams: Array<{ kind: 'EventSource' | 'WebSocket'; url: string }>;
  /** DOM mutations in the last `quietMs` (up to about 30 s back). */
  mutations: number;
  /** Time since the last request or mutation, in ms. */
  quietForMs: number;
  /** The ignore patterns in effect on the page (set by the last appIdle call). */
  ignore: string[];
  longLivedMs: number;
}

/**
 * The same picture `appIdle` reports when it times out, as data; null on a page without
 * Playnium's instrumentation (a page that owns `window.__playnium`, or one loaded before
 * the init script). `quietMs` sets the window for `mutations`.
 */
export async function idleDiagnostics(page: Page, options: { quietMs?: number } = {}): Promise<IdleDiagnostics | null> {
  return page.evaluate((quietMs) => {
    const p = (window as unknown as { __playnium?: { __v?: unknown; diagnostics?: (q: number) => unknown } }).__playnium;
    // A v1 object from an older init script has no diagnostics(): nothing to report.
    return p && p.__v === 1 && typeof p.diagnostics === 'function' ? (p.diagnostics(quietMs) as IdleDiagnostics) : null;
  }, options.quietMs ?? APP_IDLE_DEFAULTS.quietMs);
}

export function renderIdleDiagnostics(d: IdleDiagnostics, quietMs: number): string {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');
  return [
    '[playnium] appIdle: what held the page open',
    `  pending fetch/XHR: ${list(d.pending)}`,
    `  open streams (not waited on): ${list(d.streams.map((s) => `${s.kind} ${s.url}`))}`,
    `  long-lived requests, over ${d.longLivedMs} ms (not waited on): ${list(d.longLived)}`,
    `  DOM mutations in the last ${quietMs} ms: ${d.mutations} (quiet for ${d.quietForMs} ms, needs ${quietMs} ms)`,
    `  ignored patterns: ${list(d.ignore)}`,
  ].join('\n');
}

function appendToMessage(error: Error, extra: string): void {
  const head = `${error.name}: ${error.message}`;
  error.message = `${error.message}\n\n${extra}`;
  // The stack starts with the old message; keep the two in step so reporters show it once.
  if (error.stack?.startsWith(head)) error.stack = `${error.name}: ${error.message}${error.stack.slice(head.length)}`;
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
