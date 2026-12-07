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

- [x] After an auth eval run, `.playnium/auth/` contains no session file — enforced twice. `scripts/check-eval.mjs` fails the gate if the folder is not empty after the full run (teardowns and every worker included; a planted file makes it fail with a message to delete leftovers). The fast signal, the eval `the session stays in memory: nothing is written under .playnium/auth (M1-S16)`, compares the folder against a snapshot taken when the worker loads the spec (names and mtimes, no clock comparison). Red on `main`'s `auth.ts`: the eval gets `Received: ["default-b2e566cd0475.json"]` and `check-eval` reports the same file
- [x] The login-once-per-worker eval is unchanged and green — all 8 auth evals pass, including `test 1–3 of 3 starts signed in` (one login per worker) and the rejected-login cases
- [x] `docs/security.md` T-5 says what is on disk today (nothing) and when that changes — T-5 rewritten ("today: nothing is on disk"; re-opened by the story that adds a reader, M1-S02/S03); the attack-surface row says "nothing"
- [x] `pnpm gate` green — 85 + 49 unit tests, internals OK, backlog OK, `[eval] PASS — 46 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched their declared reason`; `pnpm eval:stress` 138 passed

## Notes

**As built:** the write is gone from `signIn`, along with its warning for an unwritable folder. `writeSessionFile` and `authCachePath` stay, with their unit tests, for the story that adds a reader. The cache path is still the memo key inside the worker (two baseURLs never share a session), so `WorkerSessionArgs.dir` stays; nothing is created there. Nothing exported changed. Existing files are not deleted: Playnium never published a build that wrote them, so the README tells anyone with a pre-release `.playnium/auth/` to delete it, instead of the fixture removing files.
