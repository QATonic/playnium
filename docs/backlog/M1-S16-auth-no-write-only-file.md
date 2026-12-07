---
id: M1-S16
title: authProvider — stop writing the session file until something reads it
module: 1
epic: auth
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`playnium.auth` writes live session cookies to `.playnium/auth/<role>-<hash>.json`, but
nothing reads that file (`auth.ts`: "Nothing reads the file yet"). The session is held in
memory per worker. So today the file adds a secret at rest (security.md T-5) and buys no
behavior. Write it again when a reader exists (cross-worker or cross-run reuse, M1-S02/S03).

## Scope

- Remove the write from `signIn`; keep `writeSessionFile` and its unit tests for the story
  that adds a reader.
- Update the auth eval: assert that no session file is written.
- Update README, CHANGELOG and `docs/security.md` T-5.

## Acceptance criteria

- [ ] After an auth eval run, `.playnium/auth/` contains no session file
- [ ] The login-once-per-worker eval is unchanged and green
- [ ] `docs/security.md` T-5 says what is on disk today (nothing) and when that changes
- [ ] `pnpm gate` green
