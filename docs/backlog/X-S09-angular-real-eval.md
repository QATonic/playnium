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

- [ ] Naive counterpart fails 10/10 at `--workers=8`, for the declared reason
- [ ] `gotoReady` returns `hydrated:angular` and the immediate click works, 10/10 at `--workers=8`
- [ ] No-op proof recorded in Notes
- [ ] `pnpm gate` green

## Out of scope

Analog, Angular Elements, zone.js-specific behavior.
