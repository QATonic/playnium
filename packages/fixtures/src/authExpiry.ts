import type { BrowserContext, Page, Request, Response, TestInfo } from '@playwright/test';

type StorageState = Awaited<ReturnType<BrowserContext['storageState']>>;
type Cookie = StorageState['cookies'][number];

/** How a navigation tells Playnium the session has expired (M1-S02). */
export interface AuthExpiryOptions {
  /** Statuses of a page navigation that mean "signed out". Default `[401, 403]`; `[]` turns status detection off. */
  statuses?: number[];
  /** A navigation that is redirected to a URL matching this pattern (the full URL) means "signed out". */
  loginUrlPattern?: RegExp;
}

export const AUTH_EXPIRY_DEFAULTS = { statuses: [401, 403] } as const;

export interface ExpirySignal {
  /** Where to go again after signing in; null when the navigation did not start as a GET. */
  retryUrl: string | null;
  /** `GET /dashboard → 401`: method and path only, never a query string (it may carry tokens). */
  description: string;
}

export interface NavigationFacts {
  /** Method of the first request of the redirect chain: what the test or the page asked for. */
  method: string;
  status: number;
  /** The URL that answered (after redirects). */
  url: string;
  /** The URL the navigation started at (the first request of the redirect chain). */
  startUrl: string;
  redirected: boolean;
}

/**
 * Pure rule: does this main-frame navigation's answer mean "signed out"? Whether the
 * request carried the session at all is decided separately (`carriesSession`).
 */
export function expirySignal(nav: NavigationFacts, expiry: AuthExpiryOptions | undefined): ExpirySignal | null {
  const statuses: readonly number[] = expiry?.statuses ?? AUTH_EXPIRY_DEFAULTS.statuses;
  // Only a GET is ever repeated (docs/security.md D-6): a form POST that ended on the
  // sign-in page has run, or not, and a GET to the same URL is a different action.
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

/**
 * Did this request carry the session? Every session cookie the browser would send to `url`
 * (by domain, path and expiry) must be in the request's `cookie` header: a sign-out that
 * cleared one of them (`session`, while `csrftoken` stays) is not an expired session.
 * `exact`: the values must match too, which tells the new session's requests from requests
 * sent before the re-login.
 */
export function carriesSession(cookieHeader: string | undefined, session: readonly Cookie[], url: string, exact: boolean, nowSeconds = Date.now() / 1000): boolean {
  if (!cookieHeader) return false;
  const sent = new Map<string, string>();
  for (const pair of cookieHeader.split(';')) {
    const eq = pair.indexOf('=');
    if (eq > 0) sent.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
  const applicable = session.filter((c) => applies(c, url, nowSeconds));
  if (applicable.length === 0) return false;
  return applicable.every((c) => sent.has(c.name) && (!exact || sent.get(c.name) === c.value));
}

function applies(cookie: Cookie, url: string, nowSeconds: number): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (cookie.expires > 0 && cookie.expires < nowSeconds) return false;
  const domain = cookie.domain.replace(/^\./, '').toLowerCase();
  const host = u.hostname.toLowerCase();
  if (host !== domain && !(cookie.domain.startsWith('.') && host.endsWith(`.${domain}`))) return false;
  const path = cookie.path || '/';
  return u.pathname === path || u.pathname.startsWith(path.endsWith('/') ? path : `${path}/`);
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
  testInfo: Pick<TestInfo, 'annotations'>;
}

export interface ExpiryWatch {
  /** Stop listening, wait for work in flight, and return the error the test must fail with, if any. */
  stop: () => Promise<Error | undefined>;
}

/**
 * Watches the context's main-frame navigations.
 *
 * Before a re-login: a navigation that carried the session (all its cookies) and was
 * answered as signed out starts the one re-login of this test. Playnium runs `login`, puts
 * the cookies into the live context, and repeats a GET navigation if the page is still
 * where the expired one left it.
 *
 * After it, only navigations that carried the new session's exact cookies are judged,
 * per URL path:
 * - answered normally: the new session works there;
 * - answered as signed out where the new session had worked before: the session expired
 *   again, and the test fails in teardown with a message that names it;
 * - answered as signed out where it never worked (a 403 page, or the URL that expired
 *   first): that is the app's answer for that page, not an expiry. Annotated, not failed.
 * Requests sent with the old cookies, before the re-login, are not judged at all.
 */
export function watchSessionExpiry(context: BrowserContext, args: ExpiryWatchArgs): ExpiryWatch {
  let session: readonly Cookie[] = args.session.cookies;
  let state: 'watching' | 'renewing' | 'renewed' | 'off' = 'watching';
  let failure: Error | undefined;
  const worked = new Set<string>();     // paths the new session loaded without a signed-out answer
  const appAnswer = new Set<string>();  // paths where the new session got a signed-out answer first
  const expired = new Map<Page, { signal: ExpirySignal; request: Request; landedUrl: string }>();
  const lastNavigation = new Map<Page, Request>();
  const inFlight = new Set<Promise<void>>();
  let stopped = false;
  const note = (description: string) => args.testInfo.annotations.push({ type: 'playnium:auth', description });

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
  const onResponse = (response: Response) => {
    const work = handle(response).catch(() => { /* a closed page or context: nothing left to fix */ });
    inFlight.add(work);
    void work.finally(() => inFlight.delete(work));
  };

  async function handle(response: Response): Promise<void> {
    if (state === 'off') return;
    const request = response.request();
    const page = mainFramePage(request);
    if (!page) return;
    let start = request;
    while (start.redirectedFrom()) start = start.redirectedFrom()!;
    // What this request carried, not the cookie jar now: a request sent before the re-login
    // can be answered after it.
    const cookieHeader = (await request.allHeaders())['cookie'];
    const signal = expirySignal({
      method: start.method(), status: response.status(), url: response.url(), startUrl: start.url(), redirected: start !== request,
    }, args.expiry);
    const s = state as typeof state;
    if (s === 'watching' || s === 'renewing') {
      if (!signal || !carriesSession(cookieHeader, session, request.url(), false)) return;
      expired.set(page, { signal, request, landedUrl: response.url() });
      if (s === 'watching') {
        state = 'renewing';
        await renew(signal);
      }
      return;
    }
    if (s !== 'renewed' || !carriesSession(cookieHeader, session, request.url(), true)) return;
    const path = pathOf(start.url());
    if (!signal) { worked.add(path); return; }
    if (worked.has(path)) {
      state = 'off';
      failure = new Error(
        `[playnium] auth: the session for role "${args.role}" expired again (${signal.description}) ` +
        'after Playnium had already signed in again once in this test. It signs in again at most ' +
        'once per test: a session that ends twice is shorter than the test, or the app ends it on purpose.',
      );
      note(`session expired again (${signal.description}); not signing in a second time`);
      return;
    }
    if (!appAnswer.has(path)) {
      appAnswer.add(path);
      note(`the new session got the same answer (${signal.description}): that is the app's answer, not an expiry`);
    }
  }

  async function renew(first: ExpirySignal): Promise<void> {
    let fresh: StorageState;
    try {
      fresh = await args.renew();
      await context.addCookies(fresh.cookies);
    } catch (error) {
      state = 'off';
      failure = error instanceof Error ? error : new Error(String(error));
      note(`session expired (${first.description}); signing in again failed`);
      return;
    }
    session = fresh.cookies;
    state = 'renewed';
    note(`session expired (${first.description}); signed in again`);
    for (const [page, { signal, request, landedUrl }] of expired) {
      // Repeat the navigation only where the test left the page as the expiry did: a page
      // that has navigated since (or is navigating now) belongs to the test.
      if (!signal.retryUrl || page.isClosed() || page.url() !== landedUrl || lastNavigation.get(page) !== request) continue;
      const path = pathOf(signal.retryUrl);
      note(`reloading ${path}`);
      // Not awaited, and not in `inFlight`: teardown must never wait on a navigation. The
      // "reloaded" note is the test's signal that navigating again is safe: a goto issued
      // while this one is in flight can be interrupted by it (M1-S17). The error text is
      // never noted: it carries the full URL, query string included.
      // Nothing is noted once the watch has stopped: the test is over, and a closing context
      // can reject the reload before the page reports itself closed.
      void page.goto(signal.retryUrl).then(
        () => { if (!stopped) note(`reloaded ${path}`); },
        () => { if (!stopped && !page.isClosed()) note(`the reload of ${path} did not finish: another navigation replaced it, or it failed`); },
      );
    }
    expired.clear();
  }

  context.on('request', onRequest);
  context.on('response', onResponse);
  return {
    stop: async () => {
      stopped = true;
      context.off('request', onRequest);
      context.off('response', onResponse);
      while (inFlight.size) await Promise.all([...inFlight]);
      return failure;
    },
  };
}
