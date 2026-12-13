---
id: X-S06
title: Real React and Vue hydration evals
module: X
epic: quality
status: review
size: M
agent: fixture-author
blocked-by: [X-S04, M1-S13]
prd: docs/prd/01-readiness.md
---

## Why

`gotoReady`'s React/Next and Vue/Nuxt detectors are the main reason to use it on a real
app, and they have **zero** eval coverage: every demo page is vanilla HTML. Non-negotiable 2
("every fixture ships with a red-to-green eval") is not met for them. Review also found the
React detector fires on `__reactContainer$`, which is set when `hydrateRoot()` is called,
not when hydration finishes; only a real app can tell us whether that matters.

## Scope

- New private example package `examples/frameworks` (so `flaky-demo` stays zero-dependency):
  - React: server-rendered with `react-dom/server`, hydrated with `hydrateRoot`, the client
    bundle released by the same event gate as X-S04.
  - Vue 3: `createSSRApp` + `renderToString`, same gate.
- For each: a naive dead-click test (`test.fail()`) and a `gotoReady` test that clicks right
  after it returns and asserts the effect synchronously.
- Wire into `pnpm eval`.

## Acceptance criteria

- [x] `gotoReady` returns `hydrated:react` / `hydrated:vue` and the immediate click works, 10/10 at `--workers=8`
  (`--repeat-each=10 --workers=8`: 60 passed; check-eval PASS, 20 naive reasons matched)
- [x] Naive counterparts fail 10/10 (20/20 with the declared `Received: 0`)
- [x] If the React detector proves early (click lost after `hydrated:react`), a follow-up story is written and linked, and README Limits say so
  (not answerable with this scenario, see Notes: follow-up X-S08 written, README Limits point at it)
- [x] `pnpm gate` green
  (gate: eval 81 + frameworks 6 expected, 11 + 2 naive reasons; stress 243 + 18 passed)

## Out of scope

Next.js and Nuxt full builds (too heavy for the gate); Svelte/Angular (M1-S09).

## Notes

- The gate sits in the client entry, not on the bundle: the bundle loads with the page and
  hydration waits for `GET /api/gate?key=…`. A held `<script>` would hold `load`, so plain
  `goto` would wait for hydration too and the naive case could not fail. Plain React and
  Vue SSR leave no fingerprint before their JS runs, so `gotoReady` reaches the detector
  through its `appIdle` fallback (the held gate is an app request), then reads the fingerprint
  again: `hydrated:react` / `hydrated:vue`, never `appIdle`.
- What this eval proves: the detectors recognise real React 19 and Vue 3.5 production roots
  (a renamed key would return `appIdle` and fail), and the click after `gotoReady` works.
  What it does not: whether `__reactContainer$` is early. The gate precedes `hydrateRoot`, so
  `gotoReady` reads the key only after `appIdle`'s `quietMs`, long after the commit (cold
  review). The early case is selective hydration: a `<Suspense>` boundary still dehydrated
  after React's synchronous flush drops the click (`stopPropagation`). Follow-up: X-S08.
- The `returned === false` check rules out a `gotoReady` that returns within one round trip
  of `load`; that it waits for the app is `appIdle`'s eval in flaky-demo. What is asserted
  here is the detector name and the click.
- No-op proof: `gotoReady` replaced by a plain `goto` that returns the right detector name
  fails both cases (it has returned before the release).
- New dependencies, in this private example only (devDependencies; nothing here is published): `react`/`react-dom` 19.3.1, `vue` 3.5.47,
  `esbuild` (already in the tree through tsx), `@types/react(-dom)`. `pnpm audit` covers them.
  `vue` brings `postcss`, which now also satisfies tsup's optional peer in the lockfile
  (harmless for a CSS-free build). `@vue/server-renderer` peer-depends on `vue`, so the
  leaner `@vue/runtime-dom` alone is not an option.
