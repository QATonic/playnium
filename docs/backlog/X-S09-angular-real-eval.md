---
id: X-S09
title: Real Angular SSR eval with a lazy route
module: X
epic: quality
status: in-progress
size: M
agent: fixture-author
blocked-by: [M1-S09]
prd: docs/prd/01-readiness.md
---

## Why

M1-S09's Angular detector (whole-page `ngh` rule) is proven against static marker pages only.
The case that broke its first version, a routed page hydrating after bootstrap, should be
proven against real Angular SSR with incremental hydration conventions, as X-S06 did for
React and Vue.

## Scope

- `examples/frameworks`: an Angular SSR page (`@angular/platform-server` render,
  `provideClientHydration()`, a lazy `loadComponent` route with the button), the route chunk
  held by the server until the test releases it (event-gated, X-S04).
- Naive dead click; `gotoReady` returns `hydrated:angular` and the immediate click works.
- Verify `annotateForHydration`'s call site in platform-server and the `ngh` lifecycle.

## Acceptance criteria

- [x] Naive counterpart fails 10/10 at `--workers=8`, for the declared reason
- [x] `gotoReady` returns `hydrated:angular` and the immediate click works, 10/10 at `--workers=8`
- [x] No-op proof recorded in Notes
- [x] `pnpm gate` green

## Out of scope

Analog, Angular Elements, zone.js-specific behavior.

## Notes

- **Page:** `examples/frameworks` `/angular`, Angular 22.3.3 (devDependencies of that package
  only, pinned), standalone, zoneless, JIT. `renderApplication` with `BootstrapContext`
  (one platform per request), `provideClientHydration()` on both sides. The routed page is a
  `loadComponent` route; in the page its chunk is `/chunk.js?key=…`, held until
  `/api/release`.
- **`ngh` lifecycle (verified in the installed sources and the served HTML):**
  platform-server's `renderInternal` → `prepareForHydration` → `annotateForHydration`
  writes `ngh` on each component host (`<app-root ngh="1">`, `<add-item-page ngh="0">`) and
  `__nghData__` into `#ng-state`. In the page the root hydrates at bootstrap (root
  `__ngContext__` at once); the routed page keeps `ngh` until its chunk arrives and it
  hydrates. That is the case M1-S09's whole-page rule is for.
- **Finding: event replay.** Angular 22's `provideClientHydration()` turns event replay on
  by default, but it only works with the early event contract the CLI inlines at the start of
  `<body>` (without it, `window._ejsas` is missing and replay turns itself off). Probe with
  the contract: a click before the release is recorded and replayed after hydration (1 item);
  without it, lost (0 items, and a later click works). So on a CLI-built Angular 22 app the
  naive dead click does not happen: the click is late, not lost, and what `gotoReady` saves
  is the wait. The naive case runs `contract=0` (a server that does not inline the
  contract); the replay is recorded as a scenario check. Human decision flagged in the PR.
- **Server parity:** `ngServerMode=true` and `ngDevMode=false` are set before any Angular
  module loads, as a CLI server build defines them. `platformServer` resets an
  `ngServerMode` it set itself on destroy, which concurrent renders could trip over.
- **10/10 at `--workers=8`:** the frameworks suite at `--repeat-each=10 --workers=8`:
  150 passed and 40 naive failures matched their reason before the review fixes; 160 and 40
  after them. Gate: 88 + 13, frameworks 16 + 4. `eval:stress`: 264 + 39, frameworks 48 + 12.
  Lint: the eval override of the web-first assertion rules now covers the frameworks evals.
- **No-op proofs:** (1) the Angular rule made root-only (the `[ngh]` query returns `[]`): the
  deterministic case receives `hydrated:angular` instead of
  `appIdle:after-hydration-timeout`. The main cases do not catch that variant, because
  bootstrap finishes after `load`. (2) `gotoReady` made a no-op (return after `goto`): both
  main cases fail on `returned` (expected false, received true).
- **Review fixes:** the click is counted on the button synchronously (`data-clicks`), so the
  post-condition is read once, not auto-waited (zoneless renders after the click's task). A
  `gotoReady` case on the CLI-realistic page (contract on). An `[ngh]` count of 0 is asserted
  after `gotoReady`, and `add-item-page[ngh]` in the deterministic case. The package's
  `engines` and CLAUDE.md state Angular 22's Node range. `ngDevMode` is preset (no
  `enableProdMode`). An empty render answers 500. Stale headers updated.
