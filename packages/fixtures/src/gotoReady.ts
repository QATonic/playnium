import type { Page } from '@playwright/test';
import { appIdle, type AppIdleOptions } from './appIdle.js';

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
 *   3. React / Next: a DOM node under the root carries a `__reactFiber$*` key
 *   4. Vue / Nuxt: root element has `__vue_app__`; nuxt-delay-hydration promise resolved
 *   5. Fallback: `appIdle` quiet window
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

type Detector = { name: string; test: () => boolean };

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

  // Framework-aware detection runs in the page. Returns the detector that fired, or null.
  const detected = await page
    .waitForFunction(
      () => {
        // Explicit contract: the server-rendered HTML declares `data-hydrated="false"`
        // (or `data-playnium-ready="false"`) on <html>/<body>; the client flips it to
        // "true" after hydration. If the attribute is declared, we wait for it. If it is
        // absent, the page has not opted in and we use framework fingerprints instead.
        const attrState = (): 'ready' | 'pending' | 'absent' => {
          for (const el of [document.documentElement, document.body]) {
            if (!el) continue;
            for (const name of ['data-playnium-ready', 'data-hydrated']) {
              if (!el.hasAttribute(name)) continue;
              const v = el.getAttribute(name);
              return v === 'false' ? 'pending' : 'ready';
            }
          }
          return 'absent';
        };
        const attr = attrState();
        if (attr === 'ready') return 'data-attribute';
        if (attr === 'pending') return null;

        const detectors: Detector[] = [
          {
            name: 'react',
            test: () => {
              const root = document.getElementById('__next') || document.getElementById('root') || document.body;
              if (!root) return false;
              const nodes = [root, ...Array.from(root.querySelectorAll('*')).slice(0, 200)];
              return nodes.some((n) => Object.keys(n).some((k) => k.startsWith('__reactFiber$') || k.startsWith('__reactContainer$')));
            },
          },
          {
            name: 'vue',
            test: () => {
              const w = window as unknown as { __NUXT__?: unknown; _$delayHydration?: Promise<unknown> & { __done?: boolean } };
              const root = (document.getElementById('__nuxt') || document.getElementById('app')) as (HTMLElement & { __vue_app__?: unknown }) | null;
              if (!root) return false;
              if (w._$delayHydration && !(w._$delayHydration as { __done?: boolean }).__done) {
                void w._$delayHydration.then(() => { (w._$delayHydration as { __done?: boolean }).__done = true; });
                return false;
              }
              return !!root.__vue_app__;
            },
          },
        ];
        // Only claim a framework if its root exists; otherwise fall through to appIdle.
        const hasReactRoot = !!(document.getElementById('__next') || document.getElementById('root'));
        const hasVueRoot = !!(document.getElementById('__nuxt') || document.getElementById('app'));
        for (const d of detectors) {
          if (d.name === 'react' && !hasReactRoot) continue;
          if (d.name === 'vue' && !hasVueRoot) continue;
          if (d.test()) return d.name;
        }
        if (!hasReactRoot && !hasVueRoot) return 'no-framework';
        return null;
      },
      undefined,
      { timeout: opts.hydrationTimeout, polling: 50 },
    )
    .then((h) => h.jsonValue())
    .catch(() => 'timeout');

  if (detected === 'no-framework' || detected === 'timeout') {
    await appIdle(page, opts.appIdle);
    return detected === 'timeout' ? 'appIdle:after-hydration-timeout' : 'appIdle';
  }
  return `hydrated:${detected}`;
}
