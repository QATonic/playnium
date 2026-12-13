---
id: X-S08
title: React detector during selective hydration — a dehydrated Suspense boundary
module: X
epic: quality
status: review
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

- [x] Naive counterpart fails 10/10 at `--workers=8`, for the declared reason
- [x] `gotoReady` + an immediate click works 10/10 at `--workers=8` (detector changed if needed)
- [x] No-op proof recorded in Notes
- [x] Fixtures README: the React detector Limits say what is and is not covered
- [x] `pnpm gate` green

## Out of scope

Next.js and Nuxt full builds; Vue's `defineAsyncComponent` + `<Suspense>` (experimental).

## Notes

- Proven, not refuted (React 19.3.1, Chromium): before the release the root has
  `__reactContainer$`, the boundary's `<!--$-->` marker has `__reactFiber$` in both states,
  and the button inside has none until its boundary hydrates. A click before the release is
  dropped, not replayed (a probe clicked, released, waited for the button's fiber: 0 items;
  a second click: 1).
- Detector changed: ready only when no element directly between React's markers (`$`,
  `$?`, `$!`, `$~`, `&` … `/$`, `/&`) under the root lacks `__reactFiber$`.
- No-op proof: on the build before the change, the deterministic eval
  (`react-suspense: gotoReady does not call a page with a dehydrated Suspense boundary
  hydrated`, chunk never released, `hydrationTimeout: 1000`) failed with
  `Expected: "appIdle:after-hydration-timeout", Received: "hydrated:react"`; 4 of the 7 new
  unit tests failed (every `DEHYDRATED` case). The other loop case is not a no-op proof on its
  own: its "not returned yet" check is one round trip wide (cold review).
- 10/10 at `--workers=8`: the whole frameworks suite at `--repeat-each=10 --workers=8`, twice
  (before and after the review fixes): 100/100 expected, and the naive Suspense case failed
  for its declared reason 10 times (30 naive reason checks in all).
- Gate: fixtures 174/0, reporter 155/0, eslint-config 6/0; eval 88 + 13; frameworks 10 + 3.
  Stress: 264 + 39; frameworks 30 + 9.
- Perf: `packages/fixtures/bench/frameworkState.bench.ts`: 1.2 ms per call on a hydrated page
  with 100 boundaries × 50 elements; 3.0 ms at the caps (was 17 ms before the total step
  budget and the exact key lookup).
- Cold review: BLOCKs were this paperwork. Fixed FLAGs: Activity boundaries; a 500-comment cap
  React's text separators could exhaust (now 10,000 comments, 200 boundaries, 20,000 steps);
  eval floor 9 → 10; prefix match → React's exact set; "keyed" means "reached by a hydration
  render", now worded so. NITs fixed: anything thrown keeps the old answer; second React root
  and server-action hidden inputs listed as not covered; bench committed; frameworks README.
  Left: `hold()` overwriting a second waiter for one key (pre-existing, demo server only).
