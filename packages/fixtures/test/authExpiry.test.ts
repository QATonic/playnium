import { test } from 'node:test';
import assert from 'node:assert/strict';
import { expirySignal, type NavigationFacts } from '../src/authExpiry.js';

// M1-S02: the pure rule that decides whether a main-frame navigation is an expired session.
const names = new Set(['session']);
const nav = (over: Partial<NavigationFacts> = {}): NavigationFacts => ({
  method: 'GET', status: 200, url: 'http://app.test/dashboard', startUrl: 'http://app.test/dashboard',
  redirected: false, cookieHeader: 'theme=dark; session=abc', ...over,
});

test('a 401 or 403 with the session cookie is an expiry; the retry is the same URL', () => {
  for (const status of [401, 403]) {
    assert.deepEqual(expirySignal(nav({ status }), names, undefined), { retryUrl: 'http://app.test/dashboard', description: `GET /dashboard → ${status}` });
  }
  assert.equal(expirySignal(nav({ status: 200 }), names, undefined), null);
  assert.equal(expirySignal(nav({ status: 500 }), names, undefined), null);
});

test('without the session cookie it is not an expiry (signed out on purpose, or a sign-out)', () => {
  assert.equal(expirySignal(nav({ status: 401, cookieHeader: undefined }), names, undefined), null);
  assert.equal(expirySignal(nav({ status: 401, cookieHeader: 'theme=dark' }), names, undefined), null);
  // A cookie whose name only starts like the session's does not count.
  assert.equal(expirySignal(nav({ status: 401, cookieHeader: 'session_hint=1' }), names, undefined), null);
});

test('statuses: [] turns status detection off; custom statuses replace the defaults', () => {
  assert.equal(expirySignal(nav({ status: 401 }), names, { statuses: [] }), null);
  assert.equal(expirySignal(nav({ status: 403 }), names, { statuses: [401] }), null);
  assert.ok(expirySignal(nav({ status: 419 }), names, { statuses: [419] }));
});

test('loginUrlPattern: only a redirect to the sign-in page counts, and the retry is where it started', () => {
  const loginUrlPattern = /\/login(?:\?|$)/g; // a /g pattern must not keep state between calls
  const redirected = nav({ url: 'http://app.test/login?next=%2Faccount', startUrl: 'http://app.test/account', redirected: true });
  for (let i = 0; i < 2; i++) {
    assert.deepEqual(expirySignal(redirected, names, { loginUrlPattern }), {
      retryUrl: 'http://app.test/account', description: 'GET /account → redirect to /login',
    });
  }
  // The test opened the sign-in page itself.
  assert.equal(expirySignal(nav({ url: 'http://app.test/login', startUrl: 'http://app.test/login' }), names, { loginUrlPattern }), null);
  assert.equal(expirySignal(nav({ url: 'http://app.test/login', startUrl: 'http://app.test/login', redirected: true }), names, { loginUrlPattern }), null);
  // No pattern: a redirect is just a redirect.
  assert.equal(expirySignal(redirected, names, undefined), null);
});

test('a non-GET navigation is an expiry but is never repeated', () => {
  assert.deepEqual(expirySignal(nav({ method: 'POST', status: 401 }), names, undefined), { retryUrl: null, description: 'POST /dashboard → 401' });
});

test('the description never carries a query string', () => {
  const s = expirySignal(nav({ status: 401, url: 'http://app.test/dashboard?token=secret' }), names, undefined);
  assert.ok(s && !s.description.includes('secret'), s?.description);
});
