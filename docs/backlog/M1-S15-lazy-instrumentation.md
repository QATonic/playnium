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
- [x] The strict-mode explainer still attaches its report — page selection is unit-tested with fake pages (`test/strictPages.test.ts`, 4 tests; the no-candidates case is red with the first-page fallback). Throwaway runs on real pages (the attachment check in an eval is X-S05): default page, a `context.newPage()` page next to the default one, a context-only test, and a `context` override that bypasses ours all attach the full report with the off-canvas verdict; a test that navigates after the error gets the candidates without details in 3 s instead of a teardown timeout; `explainStrictMode: false` attaches nothing
- [x] Budget P-10 in `docs/performance.md`: 0 browser launches for API-only tests — row updated to "met by M1-S15"; the `api-only` project enforces it on every eval
- [x] `pnpm gate` green — 85 + 49 unit tests, internals OK, backlog OK, `[eval] PASS — 46 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched their declared reason`; `pnpm eval:stress` 138 passed

## Notes

**Decision (human, 2026-12-01):** remove `_playniumAuto` from `PlayniumFixtures` now, before the first publish.

**As built:**

1. `context` override: `addInitScript` before `use(context)`, then the explainer in its teardown, where the test's pages are still open (Playwright closes them with the context; probed on 1.63, passing and failing tests).
2. `page` override, for one case only: a user's `context` override that builds its own context and never asks for ours (Playwright's extension guide does this with `launchPersistentContext`). On `main` the auto fixture asked for `context` and so instrumented whatever context the user returned; without this override that page silently lost instrumentation (cold review BLOCK, eval `a context override that bypasses Playnium's still gets an instrumented page`, red on the first commit with `Received: null`). A module-level `WeakSet` records the contexts our `context` fixture created; for any other context the `page` override installs the script (it applies from the page's first navigation) and runs the explainer in its teardown.
3. The explainer looks at every page of the context and reports on the first page where a candidate resolves, chosen with `count()`, which does not wait. Before, it only saw the `page` fixture's page. When no page has the candidates any more, it lists them without details: re-resolving them waited in `boundingBox()` until the teardown timed out (15 s at the default timeout, already so on `main`). New internal `attachStrictModeExplanationFromPages`, not exported from the package; `attachStrictModeExplanation(page, testInfo)` keeps its signature, and gains that no-wait behavior.
4. Ordering change: a user's `context` override that asks for `context` now runs after Playnium's, so its init scripts run after ours (before, the auto fixture added ours after them). The `foreign-global` eval relied on the old order; it now builds its own context and calls `installPlaynium` after the foreign script. No eval covers the fixture meeting a `__playnium` that is already there; it would need an init script that runs before ours, which only a context the test builds itself can have. README says all of this.
5. Unchanged: contexts from `browser.newContext()` are not instrumented (use `installPlaynium`), as before.
