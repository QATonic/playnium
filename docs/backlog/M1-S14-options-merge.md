---
id: M1-S14
title: Options — a file-level test.use({ playnium }) must not drop suite settings
module: 1
epic: api
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`playnium` is one object option. Playwright does not merge option objects, so
`test.use({ playnium: { explainStrictMode: false } })` in one spec replaces the config-level
object and silently drops `auth` and `appIdle.ignore` for that file — tests run signed out or
wait on heartbeats. Review probe: the effective option became `{"explainStrictMode":false}`.
Our own auth eval does this today (it works only because those tests never call `appIdle`).

## Scope

Every Playnium fixture reads its settings from one resolved value instead of the raw
`playnium` option, so suite-level settings survive a file-level override. The mechanism is
the human decision below.

## Decision needed (public API — human)

- **A (proposed):** keep the `playnium` option; consumers read an internal resolved value =
  deep merge of `testInfo.project.use.playnium` (config + project) and the fixture value. Keys
  the file sets explicitly win, including `undefined`. No exported type changes.
- **B:** split into per-feature options (`playniumAppIdle`, `playniumAuth`, …). Breaking, but
  cheap now because nothing is published yet. Cleaner long term, more options to document.

## Acceptance criteria

- [ ] Eval: config sets `appIdle.ignore`; a `describe` with `test.use({ playnium: { explainStrictMode: false } })` still ignores `/api/heartbeat` (assert via `appIdle` on `/busy-network` with a short timeout)
- [ ] Eval: a file can still switch a suite setting off explicitly (`auth: undefined` → signed out)
- [ ] Unit tests for the merge (nested objects, arrays replace not concatenate, explicit `undefined`)
- [ ] README "Options" section documents the merge rule
- [ ] `pnpm gate` green
