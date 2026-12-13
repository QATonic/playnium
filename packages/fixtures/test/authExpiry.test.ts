import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BrowserContext } from '@playwright/test';
import { carriesSession, expirySignal, watchSessionExpiry, type NavigationFacts } from '../src/authExpiry.js';

// M1-S02: the rules that decide whether a main-frame navigation is an expired session, and
// the watcher's state machine, driven by fake Playwright objects.
const nav = (over: Partial<NavigationFacts> = {}): NavigationFacts => ({
  method: 'GET', status: 200, url: 'http://app.test/dashboard', startUrl: 'http://app.test/dashboard', redirected: false, ...over,
});

test('a 401 or 403 is a signed-out answer; the retry is the same URL', () => {
  for (const status of [401, 403]) {
    assert.deepEqual(expirySignal(nav({ status }), undefined), { retryUrl: 'http://app.test/dashboard', description: `GET /dashboard → ${status}` });
  }
  assert.equal(expirySignal(nav({ status: 200 }), undefined), null);
  assert.equal(expirySignal(nav({ status: 500 }), undefined), null);
});

test('statuses: [] turns status detection off; custom statuses replace the defaults', () => {
  assert.equal(expirySignal(nav({ status: 401 }), { statuses: [] }), null);
  assert.equal(expirySignal(nav({ status: 403 }), { statuses: [401] }), null);
  assert.ok(expirySignal(nav({ status: 419 }), { statuses: [419] }));
});

test('loginUrlPattern: only a redirect to the sign-in page counts, and the retry is where it started', () => {
  const loginUrlPattern = /\/login(?:\?|$)/g; // a /g pattern must not keep state between calls
  const redirected = nav({ url: 'http://app.test/login?next=%2Faccount', startUrl: 'http://app.test/account', redirected: true });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(expirySignal(redirected, { loginUrlPattern }), { retryUrl: 'http://app.test/account', description: 'GET /account → redirect to /login' });
  }
  assert.equal(expirySignal(nav({ url: 'http://app.test/login', startUrl: 'http://app.test/login' }), { loginUrlPattern }), null);
  assert.equal(expirySignal(nav({ url: 'http://app.test/login', startUrl: 'http://app.test/login', redirected: true }), { loginUrlPattern }), null);
  assert.equal(expirySignal(redirected, undefined), null);
});

test('a navigation that started as a POST is never repeated, even after a redirect to a GET', () => {
  // The method is the first request's: a form POST that was redirected to the sign-in page.
  const post = nav({ method: 'POST', url: 'http://app.test/signin', startUrl: 'http://app.test/action', redirected: true });
  assert.deepEqual(expirySignal(post, { loginUrlPattern: /\/signin/ }), { retryUrl: null, description: 'POST /action → redirect to /signin' });
});

test('the description never carries a query string', () => {
  const s = expirySignal(nav({ status: 401, url: 'http://app.test/dashboard?token=secret' }), undefined);
  assert.ok(s && !s.description.includes('secret'), s?.description);
});

const cookie = (name: string, value: string, over: Partial<{ domain: string; path: string; expires: number }> = {}) =>
  ({ name, value, domain: 'app.test', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const, ...over });
const OLD = [cookie('session', 'old'), cookie('csrftoken', 'c')];
const NEW = [cookie('session', 'new'), cookie('csrftoken', 'c2')];

test('carriesSession: every applicable session cookie must be sent', () => {
  const url = 'http://app.test/dashboard';
  assert.ok(carriesSession('theme=dark; session=old; csrftoken=c', OLD, url, false));
  // A sign-out that cleared `session` but left `csrftoken` (Django's pair).
  assert.ok(!carriesSession('csrftoken=c', OLD, url, false));
  assert.ok(!carriesSession(undefined, OLD, url, false));
  assert.ok(!carriesSession('session_hint=1', OLD, url, false));
  // exact: the new session's values, not the old ones.
  assert.ok(carriesSession('session=new; csrftoken=c2', NEW, url, true));
  assert.ok(!carriesSession('session=old; csrftoken=c', NEW, url, true));
});

test('carriesSession: domain, path and expiry decide which cookies apply', () => {
  const scoped = [cookie('session', 'v'), cookie('api', 'a', { path: '/api' }), cookie('wide', 'w', { domain: '.app.test' })];
  assert.ok(carriesSession('session=v; wide=w', scoped, 'http://app.test/dashboard', true)); // `api` does not apply here
  assert.ok(!carriesSession('session=v; wide=w', scoped, 'http://app.test/api/x', true));    // here it does
  assert.ok(carriesSession('wide=w', scoped, 'http://sub.app.test/', true));                  // only the domain cookie
  assert.ok(!carriesSession('x=1', scoped, 'http://other.test/', true));                       // nothing applies: not carried
  assert.ok(carriesSession('session=v; wide=w', [...scoped, cookie('gone', 'g', { expires: 1 })], 'http://app.test/', true, 2));
});

// --- the watcher, with fakes ---------------------------------------------------------------

type Handler = (x: unknown) => void;
class FakeContext {
  handlers = new Map<string, Set<Handler>>();
  added: unknown[] = [];
  on(event: string, h: Handler) { (this.handlers.get(event) ?? this.handlers.set(event, new Set()).get(event)!).add(h); }
  off(event: string, h: Handler) { this.handlers.get(event)?.delete(h); }
  async addCookies(c: unknown[]) { this.added.push(...c); }
  emit(event: string, x: unknown) { for (const h of this.handlers.get(event) ?? []) h(x); }
}
class FakePage {
  gotos: string[] = [];
  /** Set to hold Playnium's reload open (or reject it) from the test. */
  gotoResult: Promise<null> | undefined;
  closed = false;
  constructor(public current: string) {}
  url() { return this.current; }
  isClosed() { return this.closed; }
  async goto(u: string) { this.gotos.push(u); return this.gotoResult ?? null; }
}
const header = (cookies: Array<{ name: string; value: string }>) => cookies.map((c) => `${c.name}=${c.value}`).join('; ');

/** One navigation: the request event(s), the page's URL moving, then the response event. */
function navigate(ctx: FakeContext, page: FakePage, o: { url: string; status: number; cookie?: string; method?: string; from?: string }) {
  const frame = { parentFrame: () => null, page: () => page };
  const base = { isNavigationRequest: () => true, frame: () => frame, allHeaders: async () => (o.cookie ? { cookie: o.cookie } : {}) };
  const start = { ...base, method: () => o.method ?? 'GET', url: () => o.from ?? o.url, redirectedFrom: () => null };
  const final = o.from ? { ...base, method: () => 'GET', url: () => o.url, redirectedFrom: () => start } : start;
  ctx.emit('request', start);
  if (final !== start) ctx.emit('request', final);
  page.current = o.url;
  ctx.emit('response', { request: () => final, status: () => o.status, url: () => o.url });
}
const settle = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)); };

function setup(over: { renew?: () => Promise<{ cookies: typeof NEW; origins: [] }>; expiry?: Parameters<typeof watchSessionExpiry>[1]['expiry'] } = {}) {
  const ctx = new FakeContext();
  const annotations: Array<{ type: string; description?: string }> = [];
  let renews = 0;
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  const watch = watchSessionExpiry(ctx as unknown as BrowserContext, {
    session: { cookies: OLD, origins: [] },
    renew: over.renew ?? (async () => { renews++; await gate; return { cookies: NEW, origins: [] }; }),
    expiry: over.expiry, role: 'default', testInfo: { annotations },
  });
  return { ctx, watch, annotations, renews: () => renews, release };
}
const notes = (a: Array<{ description?: string }>) => a.map((x) => x.description).join('\n');

test('watch: an expired page is signed in again once and reloaded; the new session then works', async () => {
  const { ctx, watch, annotations, renews, release } = setup();
  const page = new FakePage('about:blank');
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  await settle();
  navigate(ctx, new FakePage('about:blank'), { url: 'http://app.test/other', status: 401, cookie: header(OLD) }); // during the login
  release();
  await settle();
  assert.equal(renews(), 1);
  assert.deepEqual(page.gotos, ['http://app.test/dashboard']);
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 200, cookie: header(NEW) });
  assert.equal(await watch.stop(), undefined);
  assert.match(notes(annotations), /session expired \(GET \/dashboard → 401\); signed in again/);
});

test('watch: an authorization test (403, 200, 200, 403) is not "expired again" (review E1)', async () => {
  const { ctx, watch, annotations, release } = setup();
  const page = new FakePage('about:blank');
  navigate(ctx, page, { url: 'http://app.test/forbidden', status: 403, cookie: header(OLD) });
  await settle();
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 200, cookie: header(OLD) }); // sent before the re-login
  release();
  await settle();
  assert.deepEqual(page.gotos, [], 'the page had navigated since: no reload');
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 200, cookie: header(NEW) });
  navigate(ctx, page, { url: 'http://app.test/forbidden', status: 403, cookie: header(NEW) });
  assert.equal(await watch.stop(), undefined);
  assert.match(notes(annotations), /GET \/forbidden → 403\): that is the app's answer, not an expiry/);
});

test('watch: a sign-out that cleared the session cookie is not an expiry (review E4)', async () => {
  const { ctx, watch, renews } = setup();
  navigate(ctx, new FakePage('about:blank'), { url: 'http://app.test/dashboard', status: 401, cookie: 'csrftoken=c' });
  await settle();
  assert.equal(renews(), 0);
  assert.equal(await watch.stop(), undefined);
});

test('watch: a form POST redirected to the sign-in page is never repeated (review E5, D-6)', async () => {
  const { ctx, watch, annotations, release } = setup({ expiry: { loginUrlPattern: /\/signin/ } });
  const page = new FakePage('about:blank');
  navigate(ctx, page, { method: 'POST', from: 'http://app.test/action', url: 'http://app.test/signin', status: 200, cookie: header(OLD) });
  await settle();
  release();
  await settle();
  assert.deepEqual(page.gotos, []);
  assert.equal(await watch.stop(), undefined);
  assert.match(notes(annotations), /POST \/action → redirect to \/signin/);
});

test('watch: a request sent with the old cookies and answered after the re-login is not judged (review E6)', async () => {
  const { ctx, watch, release } = setup();
  const page = new FakePage('about:blank');
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  await settle();
  release();
  await settle();
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 200, cookie: header(NEW) });
  navigate(ctx, new FakePage('about:blank'), { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  assert.equal(await watch.stop(), undefined);
});

test('watch: a second expiry where the new session had worked fails the test', async () => {
  const { ctx, watch, renews, release } = setup();
  const page = new FakePage('about:blank');
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  await settle();
  release();
  await settle();
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 200, cookie: header(NEW) });
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 401, cookie: header(NEW) });
  const failure = await watch.stop();
  assert.equal(renews(), 1);
  assert.match(failure?.message ?? '', /\[playnium\] auth: the session for role "default" expired again \(GET \/dashboard → 401\)/);
});

test('watch: a failed re-login fails the test with the login error, and nothing is tried again', async () => {
  let calls = 0;
  const { ctx, watch } = setup({ renew: async () => { calls++; throw new Error('[playnium] auth: login for role "default" failed: 500'); } });
  navigate(ctx, new FakePage('about:blank'), { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  await settle();
  navigate(ctx, new FakePage('about:blank'), { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  const failure = await watch.stop();
  assert.equal(calls, 1);
  assert.match(failure?.message ?? '', /login for role "default" failed: 500/);
});

test('watch: "reloaded" is noted only once the reload has finished, and stop() never waits for it (M1-S17)', async () => {
  const { ctx, watch, annotations, release } = setup();
  const page = new FakePage('about:blank');
  let finish!: () => void;
  page.gotoResult = new Promise((r) => { finish = () => r(null); });
  navigate(ctx, page, { url: 'http://app.test/dashboard?token=s3cret', status: 401, cookie: header(OLD) });
  release();
  await settle();
  assert.deepEqual(page.gotos, ['http://app.test/dashboard?token=s3cret']);
  assert.match(notes(annotations), /reloading \/dashboard/);
  assert.doesNotMatch(notes(annotations), /reloaded/, 'not before the reload has finished');
  finish();
  await settle();
  assert.match(notes(annotations), /^reloaded \/dashboard$/m);
  assert.equal(await watch.stop(), undefined);
  assert.doesNotMatch(notes(annotations), /s3cret/);
});

test('watch: a reload that another navigation replaced is noted without its error text (M1-S17)', async () => {
  const { ctx, watch, annotations, release } = setup();
  const page = new FakePage('about:blank');
  let fail!: () => void;
  page.gotoResult = new Promise((_r, j) => { fail = () => j(new Error('page.goto: Navigation to "http://app.test/dashboard?token=s3cret" is interrupted by another navigation')); });
  navigate(ctx, page, { url: 'http://app.test/dashboard?token=s3cret', status: 401, cookie: header(OLD) });
  release();
  await settle();
  fail();
  await settle();
  assert.equal(await watch.stop(), undefined);
  assert.match(notes(annotations), /^the reload of \/dashboard did not finish: another navigation replaced it, or it failed$/m);
  assert.doesNotMatch(notes(annotations), /reloaded|s3cret|interrupted/);
});

test('watch: a reload cut short by a closing page is not noted (M1-S17)', async () => {
  const { ctx, watch, annotations, release } = setup();
  const page = new FakePage('about:blank');
  let fail!: () => void;
  page.gotoResult = new Promise((_r, j) => { fail = () => j(new Error('Target page, context or browser has been closed')); });
  navigate(ctx, page, { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
  release();
  await settle();
  page.closed = true;
  fail();
  await settle();
  assert.equal(await watch.stop(), undefined);
  assert.doesNotMatch(notes(annotations), /reloaded|did not finish/);
});

test('watch: a reload that settles after stop() is not noted, whichever way it ends (M1-S17)', async () => {
  for (const ending of ['resolve', 'reject'] as const) {
    const { ctx, watch, annotations, release } = setup();
    const page = new FakePage('about:blank');
    let end!: () => void;
    page.gotoResult = new Promise((r, j) => { end = ending === 'resolve' ? () => r(null) : () => j(new Error('context closed')); });
    navigate(ctx, page, { url: 'http://app.test/dashboard', status: 401, cookie: header(OLD) });
    release();
    await settle();
    assert.equal(await watch.stop(), undefined);
    end(); // the page still reports open: the context closed first
    await settle();
    assert.doesNotMatch(notes(annotations), /reloaded|did not finish/, ending);
  }
});
