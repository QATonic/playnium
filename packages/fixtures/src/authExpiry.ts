import type { BrowserContext, Page, Request, Response, TestInfo } from '@playwright/test';

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;

/** How a navigation tells Playnium the session has expired (M1-S02). */
export interface AuthExpiryOptions {
  /** Statuses of a page navigation that mean "signed out". Default `[401, 403]`; `[]` turns status detection off. */
  statuses?: number[];
  /** A navigation that is redirected to a URL matching this pattern (the full URL) means "signed out". */
  loginUrlPattern?: RegExp;
}

export const AUTH_EXPIRY_DEFAULTS = { statuses: [401, 403] } as const;

export interface ExpirySignal {
  /** Where to go again after signing in; null for a non-GET navigation, which is never repeated. */
  retryUrl: string | null;
  /** `GET /dashboard → 401`: method and path only, never a query string (it may carry tokens). */
  description: string;
}

export interface NavigationFacts {
  method: string;
  status: number;
  /** The URL that answered (after redirects). */
  url: string;
  /** The URL the navigation started at (the first request of the redirect chain). */
  startUrl: string;
  redirected: boolean;
  /** The `cookie` header the answered request carried. */
  cookieHeader: string | undefined;
}

/**
 * Pure rule: is this main-frame navigation an expired session? Only a request that still
 * carried one of the session's cookies can be one: a page the test opened signed out, or a
 * sign-out that cleared the cookie, is not.
 */
export function expirySignal(
  nav: NavigationFacts,
  sessionCookieNames: ReadonlySet<string>,
  expiry: AuthExpiryOptions | undefined,
): ExpirySignal | null {
  if (!carriesSession(nav.cookieHeader, sessionCookieNames)) return null;
  const statuses: readonly number[] = expiry?.statuses ?? AUTH_EXPIRY_DEFAULTS.statuses;
  const retryUrl = nav.method === 'GET' ? nav.startUrl : null;
  if (statuses.includes(nav.status)) {
    return { retryUrl, description: `${nav.method} ${pathOf(nav.url)} → ${nav.status}` };
  }
  const pattern = expiry?.loginUrlPattern;
  // A redirect only: a test that opens the sign-in page itself has not been signed out.
  if (pattern && nav.redirected && matches(pattern, nav.url) && !matches(pattern, nav.startUrl)) {
    return { retryUrl, description: `${nav.method} ${pathOf(nav.startUrl)} → redirect to ${pathOf(nav.url)}` };
  }
  return null;
}

function carriesSession(cookieHeader: string | undefined, names: ReadonlySet<string>): boolean {
  if (!cookieHeader || names.size === 0) return false;
  return cookieHeader.split(';').some((pair) => names.has(pair.split('=')[0]!.trim()));
}

function matches(pattern: RegExp, url: string): boolean {
  pattern.lastIndex = 0; // a /g or /y pattern keeps state between calls
  return pattern.test(url);
}

function pathOf(url: string): string {
  try { return new URL(url).pathname; } catch { return '(unparsable URL)'; }
}

export interface ExpiryWatchArgs {
  /** The storage state this context started from. */
  session: StorageState;
  /** Run the login again and make it the worker's session; rejects with a one-line error. */
  renew: () => Promise<StorageState>;
  expiry: AuthExpiryOptions | undefined;
  role: string;
  testInfo: TestInfo;
}

export interface ExpiryWatch {
  /** Stop listening, wait for work in flight, and return the error the test must fail with, if any. */
  stop: () => Promise<Error | undefined>;
}

/** True if the cookie header carries one of these exact `name=value` pairs. */
export function carriesCookie(cookieHeader: string | undefined, pairs: ReadonlySet<string>): boolean {
  if (!cookieHeader) return false;
  return cookieHeader.split(';').some((pair) => pairs.has(pair.trim()));
}

/**
 * Watches the context's main-frame navigations. On the first expired session in a test it
 * signs in again (once), puts the new cookies into the live context, and repeats the
 * navigation if the page has not navigated since. Then it judges only navigations that
 * carry the new session's cookies:
 * - the first one expired too: the app means it (a 403 the test expects, say), so it stops
 *   watching and the test goes on;
 * - the new session worked once and a later one expired: the test fails in teardown with a
 *   message that names it (at most one re-login per test).
 * Navigations answered before the new cookies are in the jar are not judged.
 */
export function watchSessionExpiry(context: BrowserContext, args: ExpiryWatchArgs): ExpiryWatch {
  const names = new Set(args.session.cookies.map((c) => c.name));
  let fresh: Set<string> | undefined; // `name=value` of the new session, once signed in again
  let state: 'watching' | 'renewing' | 'unproven' | 'proven' | 'off' = 'watching';
  let failure: Error | undefined;
  const expired = new Map<Page, { signal: ExpirySignal; request: Request; landedUrl: string }>();
  const lastNavigation = new Map<Page, Request>();
  const inFlight = new Set<Promise<void>>();
  const note = (description: string) => args.testInfo.annotations.push({ type: 'playnium:auth', description });
  const track = (promise: Promise<void>) => {
    const work = promise.catch(() => { /* a closed page or context: nothing left to fix */ });
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
  };

  const mainFramePage = (request: Request): Page | null => {
    if (!request.isNavigationRequest()) return null;
    try {
      const frame = request.frame(); // throws for a service worker's requests
      return frame.parentFrame() ? null : frame.page();
    } catch {
      return null;
    }
  };

  const onRequest = (request: Request) => {
    const page = mainFramePage(request);
    if (page) lastNavigation.set(page, request);
  };
  const onResponse = (response: Response) => track(handle(response));

  async function handle(response: Response): Promise<void> {
    if (state === 'off') return;
    const request = response.request();
    const page = mainFramePage(request);
    if (!page) return;
    let start = request;
    while (start.redirectedFrom()) start = start.redirectedFrom()!;
    // The context's cookies for that URL, not the request's own header: `allHeaders()` waits
    // for extra network events, and teardown must never wait on that. A sign-out that cleared
    // the cookie has already done so in the jar when its response arrives.
    const cookieHeader = (await context.cookies(response.url())).map((c) => `${c.name}=${c.value}`).join('; ');
    const signal = expirySignal({
      method: request.method(), status: response.status(), url: response.url(),
      startUrl: start.url(), redirected: start !== request, cookieHeader,
    }, names, args.expiry);
    const state0 = state as typeof state;
    if (state0 === 'watching') {
      if (!signal) return;
      state = 'renewing';
      expired.set(page, { signal, request, landedUrl: response.url() });
      await renew(signal);
      return;
    }
    if (state0 === 'renewing') {
      if (signal) expired.set(page, { signal, request, landedUrl: response.url() });
      return;
    }
    // Signed in again: judge only navigations that carry the new session.
    if (!fresh || !carriesCookie(cookieHeader, fresh)) return;
    if (state0 === 'unproven') {
      if (!signal) { state = 'proven'; return; }
      state = 'off';
      note(`a fresh session got the same kind of answer (${signal.description}): not an expiry, no longer watching`);
      return;
    }
    if (state0 === 'proven' && signal) {
      state = 'off';
      failure = new Error(
        `[playnium] auth: the session for role "${args.role}" expired again (${signal.description}) ` +
        'after Playnium had already signed in again once in this test. It signs in again at most ' +
        'once per test: a session that ends twice is shorter than the test, or the app ends it on purpose.',
      );
      note(`session expired again (${signal.description}); not signing in a second time`);
    }
  }

  async function renew(first: ExpirySignal): Promise<void> {
    let session: StorageState;
    try {
      session = await args.renew();
    } catch (error) {
      state = 'off';
      failure = error instanceof Error ? error : new Error(String(error));
      note(`session expired (${first.description}); signing in again failed`);
      return;
    }
    await context.addCookies(session.cookies);
    fresh = new Set(session.cookies.map((c) => `${c.name}=${c.value}`));
    for (const c of session.cookies) names.add(c.name);
    state = 'unproven';
    note(`session expired (${first.description}); signed in again`);
    for (const [page, { signal, request, landedUrl }] of expired) {
      // Repeat the navigation only where the test left the page as the expiry did: a page
      // that has navigated since (or is navigating now) belongs to the test.
      if (!signal.retryUrl || page.isClosed() || page.url() !== landedUrl || lastNavigation.get(page) !== request) continue;
      note(`reloading ${pathOf(signal.retryUrl)}`);
      // Not awaited: the test's own steps auto-wait for the reloaded page, and teardown must
      // never wait on a navigation (a closing context rejects it, which is fine).
      void page.goto(signal.retryUrl).catch(() => null);
    }
    expired.clear();
  }

  context.on('request', onRequest);
  context.on('response', onResponse);
  return {
    stop: async () => {
      context.off('request', onRequest);
      context.off('response', onResponse);
      while (inFlight.size) await Promise.all([...inFlight]);
      return failure;
    },
  };
}
