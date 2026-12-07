---
id: M1-S13
title: gotoReady — detect frameworks by fingerprint, not by element id; warn on fallback
module: 1
epic: readiness
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`gotoReady` treats `#root`/`#__next` as "React present" and `#app`/`#__nuxt` as "Vue present"
and then waits for a framework fingerprint. Those ids are also used by Vite vanilla, Svelte,
Preact and Solid templates and by hand-written apps. When no fingerprint ever appears,
`gotoReady` waits the full `hydrationTimeout` (10 s) on **every navigation**, then falls back
silently. Review probe: a plain `<div id="app">` page → `appIdle:after-hydration-timeout`
after **10,089 ms**.

## Scope

- A framework counts as present only on a fingerprint: React `__reactContainer$`/
  `__reactFiber$` keys on a root candidate, Next `self.__next_f` or `__NEXT_DATA__`, Vue
  `__vue_app__` on a root candidate, Nuxt `window.__NUXT__`. Ids are only *where to look*.
- If no fingerprint is present once the page is `appIdle`-quiet, return `'appIdle'`
  (no framework) instead of waiting for `hydrationTimeout`.
- When the `hydrationTimeout` fallback does happen, add a test annotation
  (`type: 'playnium:gotoReady'`) naming the detector that was waited on, so it shows in the
  HTML report and in `@playnium/reporter`.
- Return values are unchanged.

## Acceptance criteria

- [ ] Demo page `/plain-app` (`<div id="app">`, no framework): `gotoReady` returns `'appIdle'` in < `quietMs` + 1 s
- [ ] Existing `/hydration` and `/busy-network` evals unchanged
- [ ] A page with a fingerprint that never completes still waits and then annotates
- [ ] Performance budget P-9 added and met (`docs/performance.md`)
- [ ] README `gotoReady` Limits updated
- [ ] `pnpm gate` green

## Out of scope

New frameworks (M1-S09); real React/Vue evals (X-S06).
