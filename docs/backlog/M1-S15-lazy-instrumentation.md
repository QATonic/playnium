---
id: M1-S15
title: Lazy instrumentation — no browser for tests that do not use a page
module: 1
epic: performance
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`_playniumAuto` is an auto fixture that depends on `context` and `page`, so importing `test`
from `@playnium/fixtures` launches a browser and opens a page for **every** test — including
API-only tests that only use `request`. Review probe: an API-only test fails when the browser
executable is missing; the plain-Playwright control passes. That is wasted CI time and a
surprising behavior change for a "drop-in" `test`.

## Scope

- Install the init script by overriding the `context` fixture
  (`await context.addInitScript(…); await use(context)`), and run the strict-mode explainer by
  overriding `page` (after `use(page)`). Both only run when a test asks for them.
- Remove `_playniumAuto`.

## Decision needed (public API — human)

`_playniumAuto` is in the exported `PlayniumFixtures` type, documented as internal. Removing
it is technically a type change. Proposal: remove it before the first publish.

## Acceptance criteria

- [x] Eval project with `launchOptions.executablePath` pointing to a missing file: an API-only test using `@playnium/fixtures` passes — project `api-only` (`tests/api-only.spec.ts`): a `request`-only test and one using `playnium`/`safeClick`/`isolation` pass; a guard case that asks for `page` must fail with `browserType.launch: Failed to launch chromium because executable doesn't exist` (checked by `check-eval.mjs`). Red on `main`: both page-free cases fail with that launch error
- [x] Every page of the default context is still instrumented (existing evals green), including pages opened with `context.newPage()` — new eval `init script: a page the test opens itself with context.newPage() is instrumented too` (version 1 on both pages, the second page's long-poll tracked)
- [x] The strict-mode explainer still attaches its report — checked by a throwaway run (an automated output check is X-S05): default page, a `context.newPage()` page next to the default one, a context-only test, all three attach the full report with the off-canvas verdict; `explainStrictMode: false` attaches nothing
- [x] Budget P-10 in `docs/performance.md`: 0 browser launches for API-only tests — row updated to "met by M1-S15"; the `api-only` project enforces it on every eval
- [x] `pnpm gate` green — 81 + 49 unit tests, internals OK, backlog OK, `[eval] PASS — 45 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched their declared reason`; `pnpm eval:stress` 135 passed

## Notes

**Decision (human, 2026-12-01):** remove `_playniumAuto` from `PlayniumFixtures` now, before the first publish.

**As built:**

1. `context` override: `addInitScript` before `use(context)`. `page` override: the explainer after `use(page)`. Playwright's own `page` teardown closes the test's pages, so the explainer cannot wait for the `context` teardown when the test used `page`; the `context` teardown runs it only for tests that never asked for `page` (a module-level `WeakSet` of explained contexts, cleared at context setup for UI mode's reused context).
2. The explainer now looks at every page of the context, the `page` fixture's first, and reports on the first page where a candidate resolves (`count()`, which does not wait). Before, it only saw the `page` fixture's page. Choosing by `count()` matters: on a page without the candidates `boundingBox()` waits until teardown runs out of time (25 s in the probe). New internal `attachStrictModeExplanationFromPages`, not exported from the package; `attachStrictModeExplanation(page, testInfo)` keeps its signature and behavior.
3. Ordering change: a user's own `context` override now runs after Playnium's, so its init scripts run after ours (before, the auto fixture added ours after them). The `foreign-global` eval relied on the old order; it now builds its own context and calls `installPlaynium` after the foreign script. README says so.
4. Unchanged: contexts from `browser.newContext()` are not instrumented (use `installPlaynium`), as before.
