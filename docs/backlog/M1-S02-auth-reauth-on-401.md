---
id: M1-S02
title: authProvider — re-authenticate on session expiry
module: 1
epic: auth
status: in-progress
size: M
agent: fixture-author
blocked-by: [M1-S01]
prd: docs/prd/01-readiness.md
---

## Why

`storageState` tokens expire mid-suite on long CI runs; the resulting failures look like
application bugs (PRD 01, TestQuality auth-tax data).

## Scope

Detect expiry and re-run `login` once, transparently: a `page.on('response')` listener
sees a configurable set of expiry signals (`401`, `403`, redirect to `loginUrlPattern`),
invalidates the cache, re-runs `login`, re-applies cookies to the live context via
`context.addCookies`, and retries the original navigation once.

## Acceptance criteria

- [x] Demo server gets `/api/_expire` that invalidates all sessions; a scenario expires the session between two tests in the same worker
  (sessions are per-user server tokens; `/api/_expire?user=U` ends one user's sessions, not all,
  so parallel workers never expire each other; the serial describe in `playnium.spec.ts`)
- [x] `naive.spec.ts`: `test.fail()` showing the second test fails with 401 after `/api/_expire`
  (`failsWith(…Expected: 200…Received: 401)`; two contexts with the stored session stand in for two tests)
- [x] `playnium.spec.ts`: the second test passes; `/api/login` count increments exactly once (relative to
  the first test, so `--repeat-each` repeats in one worker hold too; plus a `loginUrlPattern` redirect case)
- [x] Option `expiry: { statuses: [401, 403], loginUrlPattern?: RegExp }` with defaults (`auth.expiry`;
  rule unit-tested in `test/authExpiry.test.ts`)
- [x] At most one re-auth per test; a second expiry in the same test fails with a clear message (nested run:
  exit 1, `[playnium] auth: the session for role "default" expired again (GET /dashboard → 401)`, 2 logins)
- [x] Session state lives in memory (M1-S16 removed the write-only file). If this story adds a reader for cross-worker reuse, it reintroduces the file with `writeSessionFile` (atomic, `0o600`) and updates `docs/security.md` T-5; otherwise nothing is written
- [x] README Limits: XHR-based apps that swallow 401s need `loginUrlPattern`
- [ ] `pnpm gate` green

## Out of scope

Refresh-token flows; multi-role switching mid-test.

## Notes

- No reader for cross-worker reuse was added, so nothing is written (the renewed session
  stays in memory); `docs/security.md` gains T-5a for the cookie-header check.
- Only a navigation that still carried the session's cookie counts, so a test that starts
  signed out, or a sign-out that clears the cookie, is never "expired".
- A 403 the test expects is not an expiry: when the first navigation with the new session
  gets the same kind of answer, Playnium stops watching for that test instead of failing
  it (eval: `/forbidden`). The cost is one extra login; README Limits says how to avoid it.
- The retry is a `page.goto` Playnium starts and does not await; the test's `goto` already
  returned the 401, and its next auto-waiting step sees the reloaded page. It is skipped if
  the page has navigated since. A `page.route` design that would make the test's own `goto`
  return 200 was not used: routing every request disables the HTTP cache.
- `AuthExpiryOptions` is not exported by name (it is `AuthOptions['expiry']`): adding an
  exported type is a human decision.
