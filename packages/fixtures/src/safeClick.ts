import type { Locator, Page } from '@playwright/test';

/**
 * `safeClick` — click once, and only once something can receive the click.
 *
 * Why: a click that lands before hydration (or on an element whose handler was detached
 * by a re-render) succeeds from Playwright's point of view and does nothing. The failure
 * shows up later as "element not found" on whatever the click should have produced.
 *
 * `safeClick` waits until the target is *handled* — a click-type listener or `on<type>`
 * handler on its composed path (up to `document`), or a native default action such as a
 * link or a form button — then clicks exactly once. It never clicks again, whatever it
 * observes afterwards: a click whose effect is delayed or invisible may already have taken
 * effect (docs/security.md D-6). What it observed is reported, never used to retry.
 */
export interface SafeClickOptions {
  /** How long (ms) to watch for a reaction after the click. Default 750. */
  reactionMs?: number;
  /**
   * Scales how long to wait for a handler before clicking: `reactionMs × attempts`. Default 3.
   * `safeClick` never sends more than one click; the name predates that.
   */
  attempts?: number;
  /** Playwright click options passthrough. */
  click?: Parameters<Locator['click']>[0];
  /**
   * If true, throw when no handler is attached within the wait; no click is sent.
   * If false, click once anyway and report what happened. Default true.
   */
  strict?: boolean;
}

export const SAFE_CLICK_DEFAULTS = { reactionMs: 750, attempts: 3, strict: true };

export interface SafeClickResult {
  /** Clicks sent. Always 1: `safeClick` never repeats a click. */
  attempts: number;
  /**
   * What happened within `reactionMs` after the click, for reporting only:
   * - `navigation` / `request` / `mutation`: observed after the click. Mutations and requests
   *   are page-wide, so background activity (a ticking clock, polling) is reported too.
   * - `handled`: the target had a handler and nothing observable happened (a delayed or
   *   invisible effect, such as a debounced submit).
   * - `none`: no handler and nothing observable (only with `strict: false`).
   * - `detached`: the page has no Playnium instrumentation (or not ours), so nothing was
   *   checked; clicked once.
   */
  reaction: 'mutation' | 'navigation' | 'request' | 'handled' | 'detached' | 'none';
}

type Counters = { mutations: number; navigations: number; href: string };
type Instrumentation = { __v?: unknown; counters(): Counters; handled?(el: Element): boolean };

async function counters(page: Page): Promise<Counters | null> {
  return page.evaluate(() => {
    const p = (window as unknown as { __playnium?: Instrumentation }).__playnium;
    return p && p.__v === 1 ? p.counters() : null; // missing or not ours: nothing to compare
  }).catch(() => null); // page may have navigated mid-evaluate; treat as reaction below
}

type Probe = { state: 'handled' | 'unhandled' | 'detached'; before: Counters | null };

// Runs in the page; Playwright serializes it, so it must stay self-contained. It also
// snapshots the counters the reaction is measured against: one round trip, not two.
const probe = (el: Element): Probe => {
  const p = (window as unknown as { __playnium?: Instrumentation }).__playnium;
  if (!p || p.__v !== 1) return { state: 'detached', before: null };
  if (typeof p.handled !== 'function') return { state: 'detached', before: p.counters() };
  return { state: p.handled(el) ? 'handled' : 'unhandled', before: p.counters() };
};

/**
 * Resolves once the element the locator points at is handled, or reports `unhandled` after
 * `timeout` ms (measured from the call, so resolving the element counts against it).
 */
async function waitForHandler(locator: Locator, timeout: number, actionTimeout?: number): Promise<Probe> {
  const deadline = Date.now() + timeout;
  const resolveTimeout = actionTimeout === undefined ? undefined : { timeout: actionTimeout };
  // Fast path, one round trip: a hydrated control is handled on the first look.
  const first = await locator.evaluate(probe, undefined, resolveTimeout);
  if (first.state !== 'unhandled') return first;

  const page = locator.page();
  // Hydration may replace the node instead of wiring it (Angular's destructive hydration,
  // React's client-render fallback). A handle pins one node, so when it leaves the document
  // the locator is resolved again and the wait goes on with the new node.
  for (;;) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) return { state: 'unhandled', before: await counters(page) };
    const handle = await locator.elementHandle(resolveTimeout);
    try {
      // The same check as `probe`, written out: a page function cannot call another one.
      const result = await page.waitForFunction(
        (el): Probe | { state: 'stale' } | false => {
          if (!el.isConnected) return { state: 'stale' };
          const p = (window as unknown as { __playnium?: Instrumentation }).__playnium;
          if (!p || p.__v !== 1) return { state: 'detached', before: null };
          if (typeof p.handled !== 'function') return { state: 'detached', before: p.counters() };
          return p.handled(el) ? { state: 'handled', before: p.counters() } : false;
        },
        handle,
        { timeout: remaining, polling: 25 },
      );
      const value = (await result.jsonValue()) as Probe | { state: 'stale' };
      if (value.state !== 'stale') return value as Probe;
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') return { state: 'unhandled', before: await counters(page) };
      throw error;
    } finally {
      void handle.dispose().catch(() => {});
    }
  }
}

export async function safeClick(locator: Locator, options: SafeClickOptions = {}): Promise<SafeClickResult> {
  const opts = { ...SAFE_CLICK_DEFAULTS, ...options };
  const page = locator.page();
  const budget = opts.reactionMs * opts.attempts;

  const { state: target, before } = await waitForHandler(locator, budget, opts.click?.timeout);
  if (target === 'unhandled' && opts.strict) {
    throw new Error(
      `playnium.safeClick: no handler attached to the target within ${budget} ms, so it was not clicked. ` +
        `Nothing on its path up to document listens for clicks and it has no native action (link, form button, form control). ` +
        `The page is probably not hydrated yet, or the control is dead. Consider gotoReady() with a readySignal, ` +
        `or pass { strict: false } to click once anyway.`,
    );
  }

  const urlBefore = page.url();
  let sawRequest = false;
  const onRequest = () => { sawRequest = true; };
  page.on('request', onRequest);
  try {
    await locator.click(opts.click);
    const reaction = await page
      .waitForFunction(
        (before) => {
          const p = (window as unknown as { __playnium?: Instrumentation }).__playnium;
          const now = p && p.__v === 1 ? p.counters() : null;
          if (!before || !now) return 'detached';
          if (now.href !== before.href || now.navigations > before.navigations) return 'navigation';
          if (now.mutations > before.mutations) return 'mutation';
          return false;
        },
        before,
        { timeout: opts.reactionMs, polling: 25 },
      )
      .then((h) => h.jsonValue() as Promise<SafeClickResult['reaction']>)
      .catch((): SafeClickResult['reaction'] => {
        // A full navigation destroys the execution context and rejects the wait.
        if (page.url() !== urlBefore) return 'navigation';
        if (sawRequest) return 'request';
        return target === 'handled' ? 'handled' : 'none';
      });
    return { attempts: 1, reaction: target === 'detached' ? 'detached' : reaction };
  } finally {
    page.off('request', onRequest);
  }
}
