---
id: M1-S12
title: appIdle — ignore patterns apply to requests already in flight
module: 1
epic: readiness
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

The init script starts with an empty ignore list; patterns arrive only when `appIdle()` is
first called, and they are checked when a request *starts*. A long-poll or stream opened
during page load is therefore tracked even when it matches `ignore`, and stays "pending"
until `longLivedMs` (15 s) — the same as the default timeout. Review probe on
`origin/main`: `appIdle({ ignore: ['/api/longpoll'], timeout: 4000 })` on a page that opens
an ignored long-poll at load → **TimeoutError after 4 s**.

## Scope

- `setIgnore(patterns)` drops in-flight entries that match the new patterns, and marks
  them so their completion does not bump `lastActivity`.
- `pending()` filters by the current ignore list as well (belt and braces).
- No change to the exposed object's shape or contract version.

## Acceptance criteria

- [x] Demo route `/long-poll` (server holds `/api/longpoll` 30 s, opened at load); `playnium.spec.ts`: `appIdle({ ignore: ['/api/longpoll'], timeout: 2000 })` resolves, and the post-condition is asserted synchronously — the case first asserts the long-poll is pending (so it really opened before the pattern), then `#status` is `loaded` and `pendingRequests()` is empty, both read synchronously. Red on `main`: `TimeoutError: page.waitForFunction: Timeout 2000ms exceeded`
- [x] Without the ignore pattern the same call times out (proves the request is tracked) — and `pendingRequests()` is then exactly `['/api/longpoll']`
- [x] Unit test of the init script logic (existing `initScript.test.ts` harness): entry dropped on `setIgnore`, completion does not reset the quiet window — the real script runs in a `node:vm` realm with a fake `window`, `fetch` and clock; 3 tests, 2 of them red without the fix
- [x] README `appIdle` Limits no longer mention the "only after first call" caveat — replaced by what happens now; the Known-issues row is removed
- [x] `pnpm gate` green — 81 + 49 unit tests, internals OK, backlog OK, `[eval] PASS — 41 expected outcomes, 0 unexpected, 0 flaky; 5 naive failures matched their declared reason`; `pnpm eval:stress` 123 passed; long-poll cases at `--repeat-each=10 --workers=8` 20 passed. P-1 unchanged: `load` median 11.7 ms vs 11.8 ms on `main` (40 interleaved loads)

## Notes

**As built:** `setIgnore` drops matching in-flight entries into a `dropped` id set, so their
later end returns early instead of bumping `lastActivity`; `pending()` also filters by the
current patterns. No change to the exposed object's shape or `__v`. A request dropped by one
call is not tracked again if a later call stops ignoring it (README says so). No naive case:
plain Playwright has no `ignore` list, so the bug is Playnium's own.
