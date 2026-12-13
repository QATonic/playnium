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
    // kept (same class, same stack), only its message gains the diagnostics. Diagnostics
    // never change which error is thrown, nor hold it back past DIAGNOSTICS_TIMEOUT_MS.
    if (error instanceof errors.TimeoutError) {
      const d = await boundedDiagnostics(page, opts.quietMs);
      if (d) {
        try { appendToMessage(error, renderIdleDiagnostics(d, opts.quietMs, opts.waitForDom)); } catch {}
      }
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

/** How long a timed-out appIdle waits for its diagnostics before throwing without them. */
const DIAGNOSTICS_TIMEOUT_MS = 1000;

// After a timeout the page may be stuck (a busy main thread), and `page.evaluate` has no time
// limit of its own. waitForFunction has one: its function returns an always-truthy wrapper, so
// it resolves at once on a responsive page, and gives up after DIAGNOSTICS_TIMEOUT_MS on a stuck one.
async function boundedDiagnostics(page: Page, quietMs: number): Promise<IdleDiagnostics | null> {
  try {
    const handle = await page.waitForFunction((q) => {
      const p = (window as unknown as { __playnium?: { __v?: unknown; diagnostics?: (q: number) => unknown } }).__playnium;
      return { d: p && p.__v === 1 && typeof p.diagnostics === 'function' ? p.diagnostics(q) : null };
    }, quietMs, { timeout: DIAGNOSTICS_TIMEOUT_MS });
    try {
      return ((await handle.jsonValue()) as { d: IdleDiagnostics | null }).d;
    } finally {
      await handle.dispose().catch(() => {});
    }
  } catch {
    return null;
  }
}

export function renderIdleDiagnostics(d: IdleDiagnostics, quietMs: number, waitForDom = true): string {
  const list = (xs: string[]) => (xs.length ? xs.join(', ') : 'none');
  return [
    '[playnium] appIdle: what held the page open',
    `  pending fetch/XHR: ${list(d.pending)}`,
    `  open streams (not waited on): ${list(d.streams.map((s) => `${s.kind} ${s.url}`))}`,
    `  long-lived requests, over ${d.longLivedMs} ms (not waited on): ${list(d.longLived)}`,
    `  DOM mutations in the last ${quietMs} ms: about ${d.mutations} (quiet for ${d.quietForMs} ms, ${waitForDom ? `needs ${quietMs} ms` : 'not required: waitForDom is off'})`,
    `  ignored patterns: ${list(d.ignore)}`,
  ].join('\n');
}

/**
 * Adds `extra` to the message, and to the stack's head so the stack (what Node and
 * `console.error` print) says it too. V8 starts a stack with `Name: message`; Playwright 1.63
 * rewrites it to start with the bare message (`page.waitForFunction: Timeout …`).
 */
export function appendToMessage(error: Error, extra: string): void {
  const old = error.message;
  // Read the stack first: V8 builds it lazily, from the message at that moment.
  const stack = error.stack;
  error.message = `${old}\n\n${extra}`;
  if (typeof stack !== 'string') return;
  for (const head of [`${error.name}: ${old}`, old]) {
    if (stack.startsWith(head)) { error.stack = `${head === old ? '' : `${error.name}: `}${error.message}${stack.slice(head.length)}`; return; }
  }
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
