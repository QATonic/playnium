# @playnium/example-frameworks

Real server-rendered React, Vue and Angular pages for `gotoReady`'s framework detectors
(X-S06, X-S08, X-S09). A separate example from `examples/flaky-demo`, which stays
zero-dependency: this one depends on `react`, `react-dom`, `vue` and Angular 22
(`@angular/core`, `common`, `compiler`, `platform-browser`, `platform-server`, `router`,
`rxjs`), and bundles each client with `esbuild` when the server starts.

| page | rendered with | hydrated with | fingerprint `gotoReady` sees |
|---|---|---|---|
| `/react` | `react-dom/server` `renderToString` | `hydrateRoot` | `__reactContainer$…` on `#root` |
| `/vue` | `vue/server-renderer` `renderToString` | `createSSRApp(...).mount` | `__vue_app__` on `#app` |
| `/react-suspense` | `react-dom/server` `renderToString` | `hydrateRoot` at once; the button in a `<Suspense>` + `lazy()` boundary | `__reactContainer$…` on `#root`, then `__reactFiber$…` on the boundary's elements |
| `/angular` | `@angular/platform-server` `renderApplication` with `provideClientHydration()` | `bootstrapApplication` at once; the button in a lazy `loadComponent` route | `ng-version` + `__ngContext__` on `<app-root>`, `ngh` on the routed page until it hydrates |

Every page renders an enabled "Add item" button that appends to `#items` once hydrated.

**The gate** (`/react`, `/vue`). With `?key=…` the bundle loads with the page but hydrates only after the server
answers `GET /api/gate?key=…`, which it holds until a test posts `/api/release?key=…`
(`apps/gate.ts`; the same idea as flaky-demo's `/hydration`). A held fetch, not a held
`<script>`: the page's `load` event fires before hydration, as it does when an app awaits
data before hydrating. (A lazy chunk, `import()`, is not an app request: `appIdle` does not wait for it, see the
fixtures README Limits. `gotoReady` waits for one only when it gates a React Suspense boundary,
as on `/react-suspense`, whose chunk `/chunk.js?key=…` is held the same way.) Without a key the page hydrates as soon as its bundle runs.

- `naive` (`tests/naive.spec.ts`, plain Playwright): `goto`, click, release. The click
  reaches a button with no handler; each case declares the error it must fail with.
- `playnium` (`tests/playnium.spec.ts`): `gotoReady` must still be waiting after `load`,
  return `hydrated:react` / `hydrated:vue` after the release, and the first click must work.
  Three plain-Playwright scenario checks prove the pages work once hydrated.

`pnpm eval` runs this suite after flaky-demo's; `scripts/check-eval.mjs` reads Playwright's
JSON report (no unexpected outcome, floors, declared failure reasons). `pnpm eval:stress`
runs it at `--repeat-each=3 --workers=8`. Port 4320.

What this proves: the detectors recognise real React 19 and Vue 3.5 roots, and the click
after `gotoReady` works. On `/react` and `/vue`, `gotoReady` reaches the detector through
`appIdle` (the gate runs before hydration), so they do not test whether a detector fires
early. `/react-suspense` does (X-S08): `hydrateRoot` runs before `load`, so the root's
`__reactContainer$` key is there at the first look, while the button's boundary waits for
`/chunk.js?key=…`, a real module request the server holds until the release.

- naive: the click before the release is lost; React 19 does not replay it.
- `playnium`: `gotoReady` waits for the boundary and the first click works; with the chunk
  never released and `hydrationTimeout: 1000`, it falls back with the fingerprint
  `dehydrated Suspense boundary` instead of answering `hydrated:react` (the answer before X-S08).

**`/angular`** (X-S09): Angular 22, standalone and zoneless, compiled JIT (`@angular/compiler`
in both bundles, decorators called as functions), so no Angular build step. Before any
Angular module loads, the server sets the globals a CLI server build defines,
`ngServerMode=true` and `ngDevMode=false` (`apps/angularServerMode.ts`); the page bundle
defines `ngDevMode=false`. The route's chunk is `/chunk.js?key=…`, held like `/react-suspense`'s.
By default the page inlines the CLI's early event contract at the start of `<body>` (the
record call platform-server adds uses `document.body`), so hydration replays early clicks;
`?contract=0` leaves it out. Angular 22 needs Node `^22.22.3 || ^24.15.0 || >=26` (this
package's `engines`).

- naive (`contract=0`): the click before the release is lost.
- `playnium`, with and without the contract: `gotoReady` waits until the routed page has no
  `ngh`, returns `hydrated:angular`, and the next click works. With the chunk never released
  and `hydrationTimeout: 1000` (`contract=0`) it falls back with the fingerprint `ngh` (a
  root-only check would answer `hydrated:angular`).
- Scenario check (default, event replay on): the early click is replayed once the route has
  hydrated and the app is stable.
- Zoneless Angular renders the list after the click's task, so the handler also counts clicks
  on the button at once (`data-clicks`); the `playnium` cases read that synchronously.

Not covered: Next.js and Nuxt builds (their payload fingerprints are unit-tested and covered
by flaky-demo's `/fingerprint`), Svelte (no detector, M1-S09), Angular's `@defer` blocks with
incremental hydration triggers, zone.js-based Angular apps, and an AOT (CLI) build.
