---
id: X-S08
title: React detector during selective hydration — a dehydrated Suspense boundary
module: X
epic: quality
status: in-progress
size: M
agent: fixture-author
blocked-by: [X-S06]
prd: docs/prd/01-readiness.md
---

## Why

`gotoReady`'s React detector fires on `__reactContainer$`, which `hydrateRoot()` sets before
hydration commits. X-S06's eval could not test whether that is early: its gate runs before
`hydrateRoot`, so `gotoReady` reaches the detector through `appIdle`, ≥ `quietMs` after the
commit (cold review of X-S06). The real-world early case is selective hydration: Next's App
Router and streaming SSR wrap the page in `<Suspense>`, `hydrateRoot` runs at `load`, and the
first look already sees the container key. A click inside a boundary that is still
dehydrated after React's synchronous flush is stopped (`stopPropagation`), not replayed.

## Scope

- `examples/frameworks`: a React page that calls `hydrateRoot` at load, with the button
  inside a `<Suspense>` + `lazy()` boundary whose chunk the server holds until a test
  releases it (event-gated, X-S04).
- Naive: `goto`, click, release → the click is lost.
- Prove or refute: `gotoReady` returns `hydrated:react` while the boundary is dehydrated, and
  the immediate click is lost. If it is, change the detector (e.g. wait for no dehydrated
  Suspense boundary under the root, or for React's commit) and make the eval green.

## Acceptance criteria

- [ ] Naive counterpart fails 10/10 at `--workers=8`, for the declared reason
- [ ] `gotoReady` + an immediate click works 10/10 at `--workers=8` (detector changed if needed)
- [ ] No-op proof recorded in Notes
- [ ] Fixtures README: the React detector Limits say what is and is not covered
- [ ] `pnpm gate` green

## Out of scope

Next.js and Nuxt full builds; Vue's `defineAsyncComponent` + `<Suspense>` (experimental).
