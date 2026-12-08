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

- [x] Eval: config sets `appIdle.ignore`; a `describe` with `test.use({ playnium: { explainStrictMode: false } })` still ignores `/api/heartbeat` (assert via `appIdle` on `/busy-network` with a short timeout)
  — `playnium.spec.ts` "options: a file-level playnium override › keeps the config appIdle.ignore" (`appIdle({ timeout: 3000, quietMs: 400 })`, sync row count 3). Red before the fix: `page.waitForFunction: Timeout 3000ms exceeded`.
- [x] Eval: a file can still switch a suite setting off explicitly (`auth: undefined` → signed out)
  — new project `suite-options` (project-level `auth` + `ignore`), `suite-options.spec.ts`: `auth: undefined` → `/dashboard` 401; `ignore: []` replaces the suite list (appIdle times out). Also red before the fix: another key keeps the sign-in (got 401) and the ignore pattern; one nested key keeps the keys beside it.
- [x] Unit tests for the merge (nested objects, arrays replace not concatenate, explicit `undefined`)
  — `packages/fixtures/test/options.test.ts`, 10 tests (also: non-plain values replace whole, inputs not mutated, own `__proto__` key pollutes nothing, resolve with/without a project value).
- [x] README "Options" section documents the merge rule
  — fixtures README "Configuring defaults › Overriding in a file: the merge rule", with its limits; the M1-S14 known-issue row is gone.
- [x] `pnpm gate` green
  — 107 + 49 unit tests; `[eval] PASS — 59 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched` (floor 52 → 59).

## Notes

- **Decision (human, 2026-12-08): A**, deep merge. No exported type or name changed.
  Implemented as `resolvePlayniumOptions` in `src/options.ts` (not exported); every
  fixture that reads `playnium` (`storageState`, `context`, `page`, `appIdle`,
  `gotoReady`, `safeClick`) goes through it.
- **"config + project" is one value, not two.** Playwright builds `project.use` with a
  one-key-deep merge (`mergeObjects`), so a project-level `playnium` replaces the config's
  whole, and `testInfo` exposes no config-level `use`. The README says to repeat shared
  settings in a project-level `playnium`; `suite-options` does exactly that.
- **Nested describes are not merged with each other**: only the project value is merged in,
  so an inner `describe`'s `playnium` still replaces an outer one. Documented as a limit.
- **The `playnium` fixture stays raw.** A test that reads `playnium` sees what it set,
  unmerged; making the fixture itself resolved would mean overriding an option fixture,
  which `test.use` then replaces. Documented.
- AC 2 needed a suite-level `auth`, which the `playnium` project cannot have (every test
  would sign in), hence the fourth eval project.
