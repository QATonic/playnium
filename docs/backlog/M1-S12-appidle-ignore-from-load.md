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

- [ ] Demo route `/long-poll` (server holds `/api/longpoll` 30 s, opened at load); `playnium.spec.ts`: `appIdle({ ignore: ['/api/longpoll'], timeout: 2000 })` resolves, and the post-condition is asserted synchronously
- [ ] Without the ignore pattern the same call times out (proves the request is tracked)
- [ ] Unit test of the init script logic (existing `initScript.test.ts` harness): entry dropped on `setIgnore`, completion does not reset the quiet window
- [ ] README `appIdle` Limits no longer mention the "only after first call" caveat
- [ ] `pnpm gate` green
