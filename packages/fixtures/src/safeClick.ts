import type { Locator, Page } from '@playwright/test';

/**
 * `safeClick` — click, then verify the page *reacted*.
 *
 * Why: a click that lands before hydration (or on an element whose handler was
 * detached by a re-render) succeeds from Playwright's point of view and does
 * nothing. The failure shows up later as "element not found" on whatever the
 * click should have produced. `safeClick` watches for any of: DOM mutation,
 * navigation / URL change, or a new request, and retries if none occurred.
 */
export interface SafeClickOptions {
  /** How long (ms) to wait for a reaction after each click. Default 750. */
  reactionMs?: number;
  /** Max click attempts. Default 3. */
  attempts?: number;
  /** Playwright click options passthrough. */
  click?: Parameters<Locator['click']>[0];
  /** If true, throw when no reaction is ever observed. Default true. */
  strict?: boolean;
}

export const SAFE_CLICK_DEFAULTS = { reactionMs: 750, attempts: 3, strict: true };

type Counters = { mutations: number; navigations: number; href: string };

async function counters(page: Page): Promise<Counters | null> {
  return page.evaluate(() => {
    const p = (window as unknown as { __playnium?: { __v?: unknown; counters(): Counters } }).__playnium;
    return p && p.__v === 1 ? p.counters() : null; // missing or not ours: nothing to compare
  }).catch(() => null); // page may have navigated mid-evaluate; treat as reaction below
}

export interface SafeClickResult {
  attempts: number;
  reaction: 'mutation' | 'navigation' | 'request' | 'detached' | 'none';
}

export async function safeClick(locator: Locator, options: SafeClickOptions = {}): Promise<SafeClickResult> {
  const opts = { ...SAFE_CLICK_DEFAULTS, ...options };
  const page = locator.page();

  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    const before = await counters(page);
    let sawRequest = false;
    const onRequest = () => { sawRequest = true; };
    page.on('request', onRequest);

    try {
      await locator.click(opts.click);
      const urlBefore = page.url();
      const reaction = await page
        .waitForFunction(
          (before) => {
            const p = (window as unknown as { __playnium?: { __v?: unknown; counters(): Counters } }).__playnium;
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
          return sawRequest ? 'request' : 'none';
        });

      if (reaction !== 'none') return { attempts: attempt, reaction };
    } finally {
      page.off('request', onRequest);
    }
  }

  if (opts.strict) {
    throw new Error(
      `playnium.safeClick: clicked ${opts.attempts}x with no DOM mutation, navigation, or request. ` +
        `The element is probably not hydrated yet or its handler is detached. ` +
        `Consider gotoReady() with a readySignal, or check the app attaches listeners before enabling the control.`,
    );
  }
  return { attempts: opts.attempts, reaction: 'none' };
}
