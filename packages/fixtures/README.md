# @playnium/fixtures

Readiness fixtures for Playwright. They fix the four flakiness traps that Playwright's
auto-waiting cannot see: application-level pending work, SSR hydration dead-clicks,
`networkidle` that never settles, and ambiguous locators on SPAs.

Playnium improves Playwright. It never replaces or patches it — everything here is
built on `test.extend()`, `addInitScript`, and public `Page`/`Locator` APIs.

## Install

```bash
npm i -D @playnium/fixtures
```

```ts
// tests/example.spec.ts
import { test, expect } from '@playnium/fixtures';

test('product details', async ({ page, gotoReady, safeClick, appIdle }) => {
  await gotoReady('/products/42');                                   // interactive, not just painted
  await safeClick(page.getByRole('button', { name: 'Show specs' })); // waits for a handler, clicks once
  await appIdle();                                                   // the app's own requests are done
  await expect(page.getByRole('table', { name: 'Specifications' })).toBeVisible();
});
```

Already have your own `test.extend()`? Compose with `mergeTests` from `@playwright/test`.

## Known issues (CTO review, 2026-11-30)

Found and reproduced on `main`; each has a story in `docs/backlog/` and a workaround until it
lands. This section shrinks as they ship.

| issue | workaround today | story |
|---|---|---|
| `test.use({ playnium: {...} })` in a file replaces the whole config-level `playnium` object, so `auth` and `appIdle.ignore` from the config disappear for that file. | Repeat every `playnium` setting in the file-level `test.use`, or keep them all in the config. | M1-S14 |
| React/Vue detection has no eval against a real React or Vue app yet. | Prefer the `data-playnium-ready` contract where you can. | X-S06 |

## Fixtures

### `appIdle(options?)`

**Problem.** `waitForLoadState('networkidle')` requires 500 ms with zero connections.
Apps with websockets, SSE, polling, or analytics beacons never get there, so it times
out. **`appIdle` waits for the app's own fetch/XHR to finish and the DOM to go quiet.**

| option | default | meaning |
|---|---|---|
| `quietMs` | `250` | no pending requests and no DOM mutations for this long |
| `timeout` | `15000` | hard limit |
| `ignore` | `[]` | RegExp sources for URLs to ignore (analytics, heartbeats); matched against the URL without its query string or fragment |
| `longLivedMs` | `15000` | a request open longer than this is a stream, not pending work |
| `waitForDom` | `true` | also require DOM mutations to settle |

Limits: only sees `fetch` and `XMLHttpRequest` issued by the page. `EventSource`,
`WebSocket`, `<img>`/`<script>` loads, and service-worker fetches are not counted —
by design, since those are the connections that break `networkidle`.

`ignore` patterns reach the page with the `appIdle()` call and apply to requests already
in flight as well, so a long-poll or stream the page opened during load is dropped at once;
its end later does not count as activity. Patterns replace the previous ones, but a request
already dropped is not tracked again if a later call stops ignoring it.

URLs are kept only up to the first `?` or `#` (and without `user:password@`), so tokens in query strings never reach
`pendingRequests()` or a failure message. An `ignore` pattern that relied on a query
parameter (`'[?&]poll=1'`) no longer matches; match on the path instead.

### `gotoReady(url, options?)`

**Problem.** SSR renders an enabled button before its listener attaches. Playwright's
auto-wait sees an actionable element, clicks it, and nothing happens (see the
"Hydration" section of Playwright's navigation docs). There is no DOM event for
"listeners attached". **`gotoReady` navigates, then waits for the framework's
hydration fingerprint or your explicit signal.** Returns which detector fired.

Detection order:
1. `readySignal` — a selector that must become visible, or a page-side predicate.
2. The explicit contract: server-render `<html data-hydrated="false">` (or
   `data-playnium-ready="false"`) and flip it to `"true"` from your post-hydration
   hook. If the attribute is declared, `gotoReady` waits for it; if absent, the page
   has not opted in and detection continues.
3. React / Next.js — a mount point or one of its first 200 descendants carries a
   `__reactFiber# @playnium/fixtures

Readiness fixtures for Playwright. They fix the four flakiness traps that Playwright's
auto-waiting cannot see: application-level pending work, SSR hydration dead-clicks,
`networkidle` that never settles, and ambiguous locators on SPAs.

Playnium improves Playwright. It never replaces or patches it — everything here is
built on `test.extend()`, `addInitScript`, and public `Page`/`Locator` APIs.

## Install

```bash
npm i -D @playnium/fixtures
```

```ts
// tests/example.spec.ts
import { test, expect } from '@playnium/fixtures';

test('product details', async ({ page, gotoReady, safeClick, appIdle }) => {
  await gotoReady('/products/42');                                   // interactive, not just painted
  await safeClick(page.getByRole('button', { name: 'Show specs' })); // waits for a handler, clicks once
  await appIdle();                                                   // the app's own requests are done
  await expect(page.getByRole('table', { name: 'Specifications' })).toBeVisible();
});
```

Already have your own `test.extend()`? Compose with `mergeTests` from `@playwright/test`.

## Known issues (CTO review, 2026-11-30)

Found and reproduced on `main`; each has a story in `docs/backlog/` and a workaround until it
lands. This section shrinks as they ship.

| issue | workaround today | story |
|---|---|---|
| `test.use({ playnium: {...} })` in a file replaces the whole config-level `playnium` object, so `auth` and `appIdle.ignore` from the config disappear for that file. | Repeat every `playnium` setting in the file-level `test.use`, or keep them all in the config. | M1-S14 |
| React/Vue detection has no eval against a real React or Vue app yet. | Prefer the `data-playnium-ready` contract where you can. | X-S06 |

## Fixtures

### `appIdle(options?)`

**Problem.** `waitForLoadState('networkidle')` requires 500 ms with zero connections.
Apps with websockets, SSE, polling, or analytics beacons never get there, so it times
out. **`appIdle` waits for the app's own fetch/XHR to finish and the DOM to go quiet.**

| option | default | meaning |
|---|---|---|
| `quietMs` | `250` | no pending requests and no DOM mutations for this long |
| `timeout` | `15000` | hard limit |
| `ignore` | `[]` | RegExp sources for URLs to ignore (analytics, heartbeats); matched against the URL without its query string or fragment |
| `longLivedMs` | `15000` | a request open longer than this is a stream, not pending work |
| `waitForDom` | `true` | also require DOM mutations to settle |

Limits: only sees `fetch` and `XMLHttpRequest` issued by the page. `EventSource`,
`WebSocket`, `<img>`/`<script>` loads, and service-worker fetches are not counted —
by design, since those are the connections that break `networkidle`.

`ignore` patterns reach the page with the `appIdle()` call and apply to requests already
in flight as well, so a long-poll or stream the page opened during load is dropped at once;
its end later does not count as activity. Patterns replace the previous ones, but a request
already dropped is not tracked again if a later call stops ignoring it.

URLs are kept only up to the first `?` or `#` (and without `user:password@`), so tokens in query strings never reach
`pendingRequests()` or a failure message. An `ignore` pattern that relied on a query
parameter (`'[?&]poll=1'`) no longer matches; match on the path instead.

### `gotoReady(url, options?)`

**Problem.** SSR renders an enabled button before its listener attaches. Playwright's
auto-wait sees an actionable element, clicks it, and nothing happens (see the
"Hydration" section of Playwright's navigation docs). There is no DOM event for
"listeners attached". **`gotoReady` navigates, then waits for the framework's
hydration fingerprint or your explicit signal.** Returns which detector fired.

Detection order:
1. `readySignal` — a selector that must become visible, or a page-side predicate.
2. The explicit contract: server-render `<html data-hydrated="false">` (or
   `data-playnium-ready="false"`) and flip it to `"true"` from your post-hydration
   hook. If the attribute is declared, `gotoReady` waits for it; if absent, the page
   has not opted in and detection continues.
 / `__reactContainer# @playnium/fixtures

Readiness fixtures for Playwright. They fix the four flakiness traps that Playwright's
auto-waiting cannot see: application-level pending work, SSR hydration dead-clicks,
`networkidle` that never settles, and ambiguous locators on SPAs.

Playnium improves Playwright. It never replaces or patches it — everything here is
built on `test.extend()`, `addInitScript`, and public `Page`/`Locator` APIs.

## Install

```bash
npm i -D @playnium/fixtures
```

```ts
// tests/example.spec.ts
import { test, expect } from '@playnium/fixtures';

test('product details', async ({ page, gotoReady, safeClick, appIdle }) => {
  await gotoReady('/products/42');                                   // interactive, not just painted
  await safeClick(page.getByRole('button', { name: 'Show specs' })); // waits for a handler, clicks once
  await appIdle();                                                   // the app's own requests are done
  await expect(page.getByRole('table', { name: 'Specifications' })).toBeVisible();
});
```

Already have your own `test.extend()`? Compose with `mergeTests` from `@playwright/test`.

## Known issues (CTO review, 2026-11-30)

Found and reproduced on `main`; each has a story in `docs/backlog/` and a workaround until it
lands. This section shrinks as they ship.

| issue | workaround today | story |
|---|---|---|
| `test.use({ playnium: {...} })` in a file replaces the whole config-level `playnium` object, so `auth` and `appIdle.ignore` from the config disappear for that file. | Repeat every `playnium` setting in the file-level `test.use`, or keep them all in the config. | M1-S14 |
| React/Vue detection has no eval against a real React or Vue app yet. | Prefer the `data-playnium-ready` contract where you can. | X-S06 |

## Fixtures

### `appIdle(options?)`

**Problem.** `waitForLoadState('networkidle')` requires 500 ms with zero connections.
Apps with websockets, SSE, polling, or analytics beacons never get there, so it times
out. **`appIdle` waits for the app's own fetch/XHR to finish and the DOM to go quiet.**

| option | default | meaning |
|---|---|---|
| `quietMs` | `250` | no pending requests and no DOM mutations for this long |
| `timeout` | `15000` | hard limit |
| `ignore` | `[]` | RegExp sources for URLs to ignore (analytics, heartbeats); matched against the URL without its query string or fragment |
| `longLivedMs` | `15000` | a request open longer than this is a stream, not pending work |
| `waitForDom` | `true` | also require DOM mutations to settle |

Limits: only sees `fetch` and `XMLHttpRequest` issued by the page. `EventSource`,
`WebSocket`, `<img>`/`<script>` loads, and service-worker fetches are not counted —
by design, since those are the connections that break `networkidle`.

`ignore` patterns reach the page with the `appIdle()` call and apply to requests already
in flight as well, so a long-poll or stream the page opened during load is dropped at once;
its end later does not count as activity. Patterns replace the previous ones, but a request
already dropped is not tracked again if a later call stops ignoring it.

URLs are kept only up to the first `?` or `#` (and without `user:password@`), so tokens in query strings never reach
`pendingRequests()` or a failure message. An `ignore` pattern that relied on a query
parameter (`'[?&]poll=1'`) no longer matches; match on the path instead.

### `gotoReady(url, options?)`

**Problem.** SSR renders an enabled button before its listener attaches. Playwright's
auto-wait sees an actionable element, clicks it, and nothing happens (see the
"Hydration" section of Playwright's navigation docs). There is no DOM event for
"listeners attached". **`gotoReady` navigates, then waits for the framework's
hydration fingerprint or your explicit signal.** Returns which detector fired.

Detection order:
1. `readySignal` — a selector that must become visible, or a page-side predicate.
2. The explicit contract: server-render `<html data-hydrated="false">` (or
   `data-playnium-ready="false"`) and flip it to `"true"` from your post-hydration
   hook. If the attribute is declared, `gotoReady` waits for it; if absent, the page
   has not opted in and detection continues.
 key.
4. Vue / Nuxt — a mount point has `__vue_app__`; honors `nuxt-delay-hydration`.
5. Fallback — `appIdle` quiet window.

A framework counts as present only on a **fingerprint** it leaves: React keys, Next's
`__NEXT_DATA__` or `self.__next_f`, Vue's `__vue_app__`, Nuxt's `__NUXT__`,
`__NUXT_DATA__` or delay-hydration promise. Element ids (`#__next`, `#root`, `#__nuxt`,
`#app`, plus `<html>`, `<body>` and its first 20 children) are only where to look. A page
with no fingerprint gets `appIdle` and returns `'appIdle'` without waiting for
`hydrationTimeout`. A page with a fingerprint is waited on; if it has not hydrated within
`hydrationTimeout`, `gotoReady` falls back to `appIdle`, returns
`'appIdle:after-hydration-timeout'` and adds a `playnium:gotoReady` annotation to the test,
e.g. `react: no hydration within 10000 ms on /checkout (fingerprint: __NEXT_DATA__); fell back
to appIdle` (the path only, never the query string). It shows in Playwright's HTML report.

| option | default | meaning |
|---|---|---|
| `readySignal` | — | selector or `() => boolean` evaluated in the page |
| `hydrationTimeout` | `10000` | max wait for a hydration signal before falling back |
| `appIdle` | — | options for the fallback |
| `waitUntil` | `'load'` | passed to `page.goto` |

Limits: Svelte/SvelteKit, Solid, Qwik, and Angular have no reliable fingerprint yet —
use `readySignal` or the data attribute. The React heuristic scans the first 200 nodes
under the root; a page whose hydrated subtree starts deeper will fall back to `appIdle`.
A client-rendered React or Vue app (no SSR) leaves no fingerprint until it mounts; with the
default `waitUntil: 'load'` its module scripts have run by then, but one that mounts after an
extra request is covered only by `appIdle`, as a framework-less page would be. A `gotoReady`
called outside a running test (a script, global setup) cannot annotate and just falls back.
The React detector fires on `__reactContainer$`, which React sets
when `hydrateRoot()` is called, not when hydration finishes; React replays early clicks,
but no eval against a real React app proves it yet (X-S06).

### `safeClick(locator, options?)`

**Problem.** A click can succeed and do nothing (pre-hydration, detached handler
after a re-render). **`safeClick` waits until something can receive the click, then
clicks exactly once.** It never clicks again: a click whose effect is delayed or invisible
(a debounced submit, a beacon) may already have worked, and a second one would be a
duplicate order.

"Something can receive the click" means one of:

- a `click`, `pointerdown`/`pointerup`, `mousedown`/`mouseup` or `touchstart`/`touchend`
  listener, or an `on<type>` handler, on the element or anything above it up to `document`,
  including the `<slot>` it is assigned to and shadow hosts;
- a native action: a link with `href`, a submit/reset button inside a form, a button with
  `popovertarget` or `commandfor`, a form control (checkbox, radio, text field, `select`…),
  a `label` with a control, a `summary`, or editable content.

While it waits, `safeClick` follows the locator: if hydration replaces the element instead
of wiring it (Angular's destructive hydration, React's client-render fallback), it waits on
the new one.

```ts
const { reaction } = await safeClick(page.getByRole('button', { name: 'Save draft' }));
// reaction: what was seen within reactionMs — 'mutation' | 'navigation' | 'request' |
//           'handled' (it had a handler; nothing visible yet) | 'none' | 'detached'
```

| option | default | meaning |
|---|---|---|
| `reactionMs` | `750` | how long to watch for a reaction after the click |
| `attempts` | `3` | scales the wait for a handler: up to `reactionMs × attempts` ms. `safeClick` never sends more than one click; the option keeps its old name |
| `strict` | `true` | throw `no handler attached` when the wait runs out; no click is sent. With `false`, click once anyway |
| `click` | — | Playwright click options passthrough |

The result's `attempts` is the number of clicks sent: always `1`. `reaction` is reported,
never used to decide anything.

Limits:

- **A click listener on `document` makes every element look handled** (jQuery-style
  delegation, React 16, some analytics). `safeClick` then clicks at once, without waiting
  for hydration. It still clicks only once, so this fails safe: the worst case is the plain
  `click()` you would have had. Listeners on `window` are not counted, because they say
  nothing about one control (Playwright adds its own there).
- React 17+ attaches its listeners to the root container at `hydrateRoot()`; before that a
  button is unhandled and `safeClick` waits. No eval against a real React app proves it yet
  (X-S06).
- A listener added with `{ once: true }` that already fired, or removed through an
  `AbortSignal`, still counts. Again the safe direction: one click, no wait.
- `reaction` is page-wide. A ticking clock or a polling request next to a dead button
  reports `'mutation'` or `'request'` for a click that did nothing; only `strict` (no
  handler → no click) catches a dead button.
- The element is checked, then clicked. If a re-render swaps it in the few milliseconds in
  between, the click goes to the new element, which was not checked.
- Native actions not in the list above are not recognized (for example the built-in
  controls of `<video controls>`). On those, `strict` throws `no handler attached`; pass
  `{ strict: false }` or use a plain `click()`.
- Keyboard activation and drag gestures are out of scope.

### Strict-mode explainer (automatic)

**Problem.** `strict mode violation: resolved to 2 elements` says *that* a locator is
ambiguous, not *why*. On SPAs the duplicate is usually a hidden mobile nav, a cached
view, or a second toast. **When a test fails with that error, Playnium attaches
`playnium-strict-mode.md`** listing each candidate with: visible?, in viewport?,
bounding box, nearest scoping ancestor (`data-testid`, `id`, landmark role), and a
suggested scoped locator. Disable with `test.use({ playnium: { explainStrictMode: false } })`.

It covers every page of the test's context, including ones opened with `context.newPage()`,
and reports on the first page where a candidate still resolves. When two pages both show
the candidates, that is the first one opened, even if the violation happened on the other.
When no page shows them any more (the test navigated after the error), they are listed
without details. Pages from a context you create yourself with `browser.newContext()` are
not covered.

Limits: candidates are re-resolved from the `aka` locators Playwright prints; if a
candidate has no `aka`, it is listed without details.

The `aka` text contains accessible names from the page under test, so it is **parsed,
never evaluated as code**. The parser understands `getByRole`, `getByText`, `getByLabel`,
`getByPlaceholder`, `getByTestId`, `getByTitle`, `getByAltText`, `locator`, `filter`,
`first`, `last`, and `nth`, with string, regex, number, and boolean arguments and flat
option objects. A candidate whose chain has any other shape is still listed, but without
details (visible, viewport, box, scope, suggestion). Unsupported shapes:

- any other method — `and`, `or`, `frameLocator`, `contentFrame`, `getByRole(...).describe()`, …
- options that take a locator — `filter({ has: … })`, `filter({ hasNot: … })`, `locator('x', { has: … })`
- option keys the method does not document, and nested objects or arrays as option values
- template literals, string concatenation, identifiers, or any expression as an argument
- chains longer than 2000 characters

### Sign in once per worker: `playnium.auth`

**Problem.** Logging in through the UI in every test costs seconds per test, trips rate
limits, and turns a slow login page into failures that have nothing to do with the test.
Playwright's answer is to log in once and reuse `storageState`; every team writes that
plumbing again. **`playnium.auth` calls your login function once per worker and starts
every test in that worker already signed in.**

```ts
// playwright.config.ts
export default defineConfig<{ playnium: PlayniumOptions }>({
  use: {
    baseURL: 'https://staging.example.com',
    playnium: {
      auth: {
        login: async ({ request }) => {
          await request.post('/api/login', {
            data: { user: process.env.E2E_USER, password: process.env.E2E_PASSWORD },
          });
        },
      },
    },
  },
});
```

```ts
test('dashboard', async ({ page }) => {
  await page.goto('/dashboard'); // already signed in; no fixture to ask for
});
```

| option | default | meaning |
|---|---|---|
| `auth.login` | none (auth is off) | `({ request }) => Promise<StorageState \| void>`. `request` is a fresh API request context bound to your `baseURL` that throws on a 4xx/5xx response. The cookies it holds when `login` returns become the session. Return a storage state yourself to use that instead. |

How it behaves:

- `login` runs when the first test of a worker starts; later tests in that worker reuse
  the result. Four workers mean four logins per run.
- It is applied through Playwright's `storageState` option. A `storageState` in your config
  is replaced while `auth` is set. One set with `test.use()` in a file or `describe` wins,
  so `test.use({ storageState: { cookies: [], origins: [] } })` starts a test signed out.
- If `login` throws, every test in scope fails during setup with
  `[playnium] auth: login for role "default" failed: <first line of the error>`, for
  example `… failed: apiRequestContext.post: 401 Unauthorized`. Only the first line of
  the original error is kept, because Playwright appends the response body and request log
  to it and prints errors into reports and traces. To see more, catch and log inside your
  own `login`. There is no retry: the worker remembers the failure.
- If `login` succeeds but leaves no cookies and returns nothing, that is an error too,
  rather than a suite that silently runs signed out.
- The session lives in the worker's memory only; nothing is written to disk. Your
  password never passes through Playnium: `login` closes over it. Traces of signed-in
  tests (`trace.zip`) do contain the session cookies, so treat them as secrets. A
  `.playnium/auth/` folder left by a pre-release build held live cookies: delete it.

Limits:

- Cookies only, unless you return a storage state: a token your app keeps in
  `localStorage` is not captured by an API login. IndexedDB and `sessionStorage` are
  never carried over.
- No cross-origin sign-in. `request` talks to your `baseURL`; a login that redirects
  through an identity provider on another origin needs you to drive it and return the state.
- The session is not reused across workers or across runs: each worker logs in once.
  An expired session is not detected or renewed (planned).
- One role. Suites that need an admin and a customer in the same run are not covered yet
  (planned).
- The first test of a worker triggers `login` even if that test never opens a page.
- `login` runs inside that first test, so its time counts against that test's timeout. A
  login slower than your test timeout fails the test, and the new worker Playwright starts
  will log in again.
- A login that fails with a 2xx status and still sets some cookie (a CSRF or tracking
  cookie) is not recognised as a failure. Check the response in your `login` and throw.
- Playwright starts a new worker after a test fails unexpectedly, so a broken login is
  attempted again by each new worker.
- `request` gets your `baseURL` and `ignoreHTTPSErrors` only. Proxy settings, extra HTTP
  headers, HTTP credentials and client certificates from your config are not applied to it.
- The 4xx/5xx check uses Playwright's `failOnStatusCode` context option. On a Playwright
  version without it, a rejected login shows up as the "left no cookies" error instead.
- On Windows the file mode is not enforced by the operating system.
- `test.use({ playnium: { auth } })` in a test file replaces the whole `playnium` object
  from your config (Playwright does not merge option objects), so repeat your other
  `playnium` settings there or keep `auth` in the config.

### One tenant per worker: `isolation`

**Problem.** Playwright gives every test a fresh browser context, but your backend is
shared. Two workers that edit the same account or the same rows see each other's data, and
which test fails depends on timing. **`isolation` gives each worker its own name to put on
everything it creates, and hooks to create and delete a tenant or user for it.**

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import type { PlayniumOptions, PlayniumWorkerOptions } from '@playnium/fixtures';

export default defineConfig<{ playnium: PlayniumOptions }, { playniumWorker: PlayniumWorkerOptions }>({
  use: {
    baseURL: 'https://staging.example.com',
    playniumWorker: {
      isolation: {
        setup: async (isolation, request) => {
          await request.post('/api/test-tenants', { data: { name: isolation.tag } });
        },
        teardown: async (isolation, request) => {
          await request.delete(`/api/test-tenants/${isolation.tag}`);
        },
      },
    },
  },
});
```

```ts
test('create an order', async ({ page, isolation }) => {
  await page.setExtraHTTPHeaders({ 'X-Tenant': isolation.tag });
  await page.goto('/orders/new');
  await page.getByLabel('Name').fill(isolation.prefix('order')); // pw-2-9f3a1c0e-order
});
```

`isolation` is a worker-scoped fixture:

| member | value | use it for |
|---|---|---|
| `id` | `<workerIndex>-<runId>`, e.g. `2-9f3a1c0e` | anything that needs a short unique key |
| `tag` | `pw-<id>` (letters, digits, `-`, `_`) | a tenant name, header value or URL segment |
| `prefix(name)` | `pw-<id>-<name>` | names of rows the worker creates |

`runId` is the `PLAYNIUM_RUN_ID` environment variable when it is set (other characters
become `-`, at most 32 are kept). Otherwise it is 8 random hex characters chosen by each
worker process.

| option (`playniumWorker.isolation`) | default | meaning |
|---|---|---|
| `setup(isolation, request)` | none | runs once per worker, before the first test that uses `isolation` |
| `teardown(isolation, request)` | none | runs once when that worker shuts down, including after a failed test or a `setup` that threw |

`request` is an API request context bound to the `baseURL` from your config or project
(or the URL Playwright derives from `webServer.port`). `playniumWorker` is
a worker-scoped option: set it in the config, per project, or with a top-level
`test.use()` in a file, not inside a `describe`.

Limits:

- It does not isolate anything by itself. It hands you a unique name; your backend must
  have something to scope by it (a tenant, an account, a name prefix).
- It does not isolate shared external services (a payment sandbox, an email inbox, a
  third-party API). Mock those, or give them their own per-worker resource in `setup`.
- Tests in one worker share its tenant. They run one after another, so they cannot race,
  but one test can still see rows an earlier test left behind.
- The hooks run only in a worker where some test asks for the `isolation` fixture.
- Playwright starts a new worker after a test fails unexpectedly or times out. The new
  worker has a new index, so it gets a new `id` and runs `setup` again. The old worker's
  `teardown` still runs, but not necessarily before the new worker starts.
- `teardown` does not run if the worker process is killed (a CI job cancelled, an
  out-of-memory kill). With `PLAYNIUM_RUN_ID` set, every tag of a run starts with
  `pw-<n>-<runId>`, which lets a cleanup job find leftovers. Without it the random part
  differs per worker.
- With `PLAYNIUM_RUN_ID` set, uniqueness is yours to guarantee. Every Playwright process
  numbers its workers from 0, so two runs, or two shards of one run, that share a value
  get the same ids. Put the shard or job index in it: `PLAYNIUM_RUN_ID=$RUN-$SHARD`.
- `setup` and `teardown` each get the test timeout. A `setup` that runs out of time fails
  the test and `teardown` is **not** called for it, so a half-created tenant can be left
  behind. There is no option to raise this budget yet.
- If `setup` throws and `teardown` then throws too, you get the `setup` error. A
  `teardown` that throws on its own is reported by Playwright as a worker error: the run
  exits with a failure although every test passed, and the Playnium report does not show it.
- A top-level `test.use({ playniumWorker })` gives that file workers of its own, so
  `setup` runs at least once per such file. Prefer the config or a project.
- The hooks' `request` takes `baseURL` and `ignoreHTTPSErrors` from the config or project.
  A `baseURL` set with `test.use()` in a file is not visible to it, and neither are proxy
  settings, extra headers, HTTP credentials, client certificates or a signed-in session
  from `playnium.auth`.

## Configuring defaults

```ts
// playwright.config.ts
import { defineConfig } from '@playwright/test';
import type { PlayniumOptions } from '@playnium/fixtures';

export default defineConfig<{ playnium: PlayniumOptions }>({
  use: {
    playnium: {
      appIdle: { ignore: ['/analytics', '/heartbeat'] },
      gotoReady: { readySignal: '[data-app-ready]' },
    },
  },
});
```

`playnium.appIdle` also applies to `gotoReady`'s `appIdle` fallback, so an `ignore`
pattern set once covers both. A per-call `gotoReady(url, { appIdle })` overrides only
the keys it sets.

A `test.use({ playnium: { ... } })` in a file or `describe` **replaces** the config's
`playnium` object; Playwright does not merge option objects. Repeat the settings you need
there (M1-S14 will merge them).

## What runs in your page

`@playnium/fixtures` injects one script with `addInitScript`, on the test's `context`
when it is created: every page of that context gets it, the `page` fixture's and any from
`context.newPage()`. A test that uses nothing that needs a browser (no `page`, `context`,
`browser`, `appIdle` or `gotoReady`; an API-only test that uses `request`) launches none.

- A context you create with `browser.newContext()` is yours: call `installPlaynium(page)`
  on it.
- A `context` override of your own that asks for `context` runs after Playnium's, so its
  init scripts run after ours.
- A `context` override that builds its own context instead (a persistent context for an
  extension, say) bypasses Playnium's. The `page` fixture's page is then instrumented
  when the test starts, and the explainer still runs; other pages of that context need
  `installPlaynium(page)`.

The script runs in the page's main
world, next to your app's code, so it is built to stay out of the way:

- It exposes a single frozen object, `window.__playnium`, holding functions and a version
  marker. All counters live in a closure the page cannot reach.
- Of each `fetch`/XHR it keeps the URL without query string or fragment, and a start time.
  It never reads request or response headers or bodies.
- `EventTarget.prototype.addEventListener`/`removeEventListener` are wrapped (as `Proxy`s,
  so `toString()` still reads `[native code]`) to note which nodes have click-type
  listeners, for `safeClick`. Listeners are held weakly; they are never called, read or
  exposed. Other event types pass straight through.
- `window.fetch` becomes an accessor property, so calls through a `fetch` your app (or an
  SDK) assigns later are still tracked, as are calls through any `window.fetch` read
  earlier. Side effects of that:
  - After `window.fetch = mine`, reading `window.fetch` returns a `Proxy` of `mine`.
    Calls, properties and `toString()` go through to `mine`, but `window.fetch === mine`
    is `false`. An SDK that restores with `if (window.fetch === myPatch) window.fetch = original`
    will leave its patch in place.
  - `Object.getOwnPropertyDescriptor(window, 'fetch')` has `get`/`set`, not `value`.
  - A patch that calls the previous `fetch` only after an `await` is listed twice in
    `pendingRequests()` while it runs. Both entries end together, so `appIdle` is unaffected.
- If `window.__playnium` already exists and is not Playnium's, the script logs one
  `console.warn` and installs nothing. If page code overwrites it later, the helpers
  notice. In both cases `appIdle` returns immediately and `safeClick` reports
  `reaction: 'detached'` after one click; neither waits on an object it does not own.

A page can still degrade the signal on purpose: call `window.__playnium.setIgnore`,
fetch through an iframe's `fetch` without assigning it to `window.fetch`, or replace the
accessor with `Object.defineProperty(window, 'fetch', { value })`. The result is
a wrong `appIdle` answer; page code gains nothing else from the object.

## Using without the bundled `test`

```ts
import { installPlaynium, appIdle, gotoReady, safeClick } from '@playnium/fixtures';
await installPlaynium(page);
await gotoReady(page, '/');
```
