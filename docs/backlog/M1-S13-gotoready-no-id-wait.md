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

- [x] Demo page `/plain-app` (`<div id="app">`, no framework): `gotoReady` returns `'appIdle'` in < `quietMs` + 1 s — evals `plain-app: … #app …` and `… #root …` assert `'appIdle'`, < 1,250 ms after `load` and no annotation; red on `main` (`Received: "appIdle:after-hydration-timeout"`)
- [x] Existing `/hydration` and `/busy-network` evals unchanged — no edits to them; `-g "hydration|busy-network|duplicates|M1-S13"` 14 passed, full eval 52/52
- [x] A page with a fingerprint that never completes still waits and then annotates — `/fingerprint?fw=next|nuxt` with `hydrationTimeout: 1500`: `'appIdle:after-hydration-timeout'`, ≥ 1,500 ms after `load`, one `playnium:gotoReady` annotation `react|vue: no hydration within 1500 ms (fingerprint: …)` with no URL in it; red on `main` (no annotation). With `hydrate=1`: `hydrated:react` / `hydrated:vue`, no annotation
- [x] Performance budget P-9 added and met (`docs/performance.md`) — 20 loads of `/plain-app` (`#app`/`#root` alternating): median 295 ms, p90 321 ms after `load` (budget 1,250 ms; was 10,089 ms)
- [x] README `gotoReady` Limits updated — fingerprint list, Next/Nuxt root ownership, the annotation, client-rendered apps that mount after `load` (dynamic `import()`, MSW), outside-a-test; known-issue row removed
- [x] `pnpm gate` green — 97 + 49 unit tests (12 new in `frameworkState.test.ts`), `[eval] PASS — 52 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched`; `pnpm eval:stress` 156 passed at 8 workers

## Out of scope

New frameworks (M1-S09); real React/Vue evals (X-S06).

## Notes

**As built.**
- The page-side rule moved to `frameworkState.ts`, a JS string like `handledRule.ts`, so it is
  unit-tested in `node:vm` with a fake document. `gotoReady` polls it with string
  expressions (`waitForFunction`/`evaluate` accept them); `src` still evaluates nothing itself.
- Where to look: `#__next`, `#root`, `#__nuxt`, `#app`, `<html>`, `<body>` and its first 20
  children (was: the first of `#__next`/`#root`, or `#__nuxt`/`#app`). React also matches
  `__reactContainer$` on `document` (Next App Router hydrates the document).
- Fingerprints beyond the story's list: `#__NEXT_DATA__` and `#__NUXT_DATA__` script elements
  (the server-rendered payloads, present before any JS runs) and the nuxt-delay-hydration
  promise. Without the script elements a Next page would look framework-less until its
  bundle ran.
- No fingerprint → `appIdle` right away, then one re-check: with `waitUntil: 'commit'` the
  markup may arrive later, so a fingerprint that appears while the page settles is still
  waited on, within what is left of `hydrationTimeout`.
- Only the hydration wait falls into the fallback. An `appIdle` timeout on a framework-less
  page still fails the call, as before (the old code's catch-all did not cover it either).
- The annotation goes through `test.info()`, so a standalone `gotoReady(page, …)` inside a
  test annotates too; outside a test it is skipped. It carries no URL (security rule 7: paths
  such as `/reset/<token>` can be secrets), and it is written only on a real
  `errors.TimeoutError`: a page that navigated or closed mid-wait falls back without claiming
  "no hydration within N ms".
- After the cold review: on a page with `__NEXT_DATA__`/`self.__next_f` only `#__next` (and
  `<html>`/`<body>` themselves, for the App Router) counts for React; on a Nuxt page React
  keys are ignored, so a React widget in a body child cannot pass for the app. The re-check
  after `appIdle` tolerates a destroyed context (client-side redirect right after load;
  the review's probe threw in 55 of 123 runs before this).
- Tradeoff for a human (flagged in the PR): a client-only SPA that mounts after something
  `appIdle` cannot see (dynamic `import()`, MSW `worker.start()`, IndexedDB) used to be
  waited on through its empty `#root`; now `gotoReady` returns `'appIdle'` before it mounts.
  Auto-waiting Playwright calls are unaffected; the README points synchronous reads to
  `readySignal` / `data-playnium-ready`. The alternative is to keep waiting on an *empty*
  mount point with no fingerprint.
- Not done: the story's Why says the annotation shows "in `@playnium/reporter`" too. The
  reporter reads no annotations today; no criterion covers it. Proposed as a reporter story.
