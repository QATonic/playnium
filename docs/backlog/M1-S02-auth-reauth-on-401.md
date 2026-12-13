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

- [ ] Demo server gets `/api/_expire` that invalidates all sessions; a scenario expires the session between two tests in the same worker
- [ ] `naive.spec.ts`: `test.fail()` showing the second test fails with 401 after `/api/_expire`
- [ ] `playnium.spec.ts`: the second test passes; `/api/login` count increments exactly once
- [ ] Option `expiry: { statuses: [401, 403], loginUrlPattern?: RegExp }` with defaults
- [ ] At most one re-auth per test; a second expiry in the same test fails with a clear message
- [ ] Session state lives in memory (M1-S16 removed the write-only file). If this story adds a reader for cross-worker reuse, it reintroduces the file with `writeSessionFile` (atomic, `0o600`) and updates `docs/security.md` T-5; otherwise nothing is written
- [ ] README Limits: XHR-based apps that swallow 401s need `loginUrlPattern`
- [ ] `pnpm gate` green

## Out of scope

Refresh-token flows; multi-role switching mid-test.
