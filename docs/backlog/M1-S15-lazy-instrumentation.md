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

- [ ] Eval project with `launchOptions.executablePath` pointing to a missing file: an API-only test using `@playnium/fixtures` passes
- [ ] Every page of the default context is still instrumented (existing evals green), including pages opened with `context.newPage()`
- [ ] The strict-mode explainer still attaches its report
- [ ] Budget P-10 in `docs/performance.md`: 0 browser launches for API-only tests
- [ ] `pnpm gate` green
