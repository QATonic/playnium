---
id: M1-S01
title: authProvider — API login with storageState cache
module: 1
epic: auth
status: in-progress
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

Per-test UI login costs 5–15 s each, triggers rate limits, and buries real failures under
login timeouts (PRD 01). Playwright's documented pattern (setup project + `storageState`)
works but every team re-implements it and gets expiry wrong.

## Scope

`authProvider` fixture: given a `login(request, credentials) => Promise<StorageState | void>`
function, call it once per worker, cache the resulting `storageState` under
`.playnium/auth/<role>.json` (mode 0600, gitignored), and apply it to the test context.

```ts
test.use({ playnium: { auth: { login: async ({ request }) => { await request.post('/api/login', { data: creds }); } } } });
```

## Acceptance criteria

- [ ] `examples/flaky-demo` gets `/login` (form + `/api/login` JSON) and a `/dashboard` that 401s without a session cookie
- [ ] `naive.spec.ts`: a `test.fail()` case showing 3 tests each performing UI login and the total time > 3× one login
- [ ] `playnium.spec.ts`: 3 tests using `authProvider`; `/api/login` is hit exactly once per worker (assert via server counter endpoint `/api/_stats`)
- [ ] Cache file is written with mode `0o600`; `.playnium/auth/` is in `.gitignore`
- [ ] Cache is keyed by role name + a hash of `baseURL`; different baseURL → different file
- [ ] If `login` throws, the error names the role and the status code; no retry loop
- [ ] README section: problem → example → options → limits (limits: cookies only, no IndexedDB; no cross-origin storage)
- [ ] `pnpm gate` green

## Out of scope

Re-auth on 401 (M1-S02), multi-role (M1-S03), TOTP (M1-S04).

## Notes

Use `context.storageState()` after the login function runs on a fresh context created
inside the fixture; apply via `browser.newContext({ storageState })` on the test's context
through the `storageState` option override. Do not touch the user's `page` fixture ordering.
