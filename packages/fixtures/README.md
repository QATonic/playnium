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

None open. (X-S08, React's selective hydration, shipped: see the React detector below.)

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

Limits: only waits on `fetch` and `XMLHttpRequest` issued by the page. `EventSource`,
`WebSocket`, `<img>`/`<script>` loads, and service-worker fetches are not waited on —
by design, since those are the connections that break `networkidle`.

**When it times out**, the error (still Playwright's `TimeoutError`) says what held the
page open (M1-S08). On the demo's `/busy-network` with `{ timeout: 500, quietMs: 10_000 }`
(the numbers vary from run to run):

```
page.waitForFunction: Timeout 500ms exceeded.

[playnium] appIdle: what held the page open
  pending fetch/XHR: none
  open streams (not waited on): EventSource /events
  long-lived requests, over 15000 ms (not waited on): none
  DOM mutations in the last 10000 ms: about 5 (quiet for 412 ms, needs 10000 ms)
  ignored patterns: /api/heartbeat
```

The diagnostics are read in at most 1 s after the timeout; a page too busy to answer gets
the plain timeout. They never replace the error that is thrown.

The same picture is available as data with `idleDiagnostics(page, { quietMs? })`, a sibling
of `pendingRequests(page)`: `{ pending, longLived, streams, mutations, quietForMs, ignore,
longLivedMs }`, or `null` on a page without Playnium's instrumentation. Open
`EventSource`/`WebSocket` connections are counted for this only (at most 100 remembered,
held weakly, closed ones dropped first), and only in the main frame: streams an iframe
opens are not listed. `mutations` is counted in 50 ms buckets, so it is approximate, and
reaches back about 30 s at most. `ignore` shows the patterns the last `appIdle()` call set
on the page.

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
3. Angular — see below. Checked first, so a React or Vue widget on an Angular page cannot
   stand in for it.
4. React / Next.js — a mount point or one of its first 200 descendants carries a
   `__reactFiber$` / `__reactContainer$` key. On a Next page only Next's own root counts
   (`#__next`, or the document for the App Router), so a React widget elsewhere on the page
   is not mistaken for the app. The root is hydrated only when no `<Suspense>` or
   `<Activity>` boundary under it is still server HTML (X-S08): an element directly between
   React's markers (`<!--$-->` … `<!--/$-->`, `<!--&-->` … `<!--/&-->`) without a
   `__reactFiber$` key means a hydration render has not reached its boundary yet (a lazy chunk
   or data it waits for), and `gotoReady` waits too (fingerprint `dehydrated Suspense
   boundary` or `dehydrated Activity boundary`).
5. Vue / Nuxt — a mount point has `__vue_app__`; honors `nuxt-delay-hydration`. On a Nuxt
   page React keys are ignored.
6. Fallback — `appIdle` quiet window.

Angular (M1-S09): present when a mount point (usually `<app-root>`, a body child) has
`ng-version`, which the server renders too. Hydrated when every such root has
`__ngContext__` (Angular sets it on each host it creates) **and no element on the page still
has `ngh`**: with SSR hydration the server puts `ngh` on every component host and Angular
removes it as it creates that component, so a routed page (a lazy `loadComponent`) that
hydrates after bootstrap keeps `gotoReady` waiting. `ngh` inside an `@defer` block (`ngb`)
hydrates on its own trigger and is not waited for. A root the server marked
`ngSkipHydration` (ShadowDom, i18n without i18n hydration) or an SSR page without hydration
has no `ngh`; it is waited for until Angular creates it. Source: `@angular/core` 22.3,
`fesm2022/_debug_node-chunk.mjs` (`ng-version` on the root host, `ngh` removed in
`retrieveHydrationInfo` and `renderComponent`, `__ngContext__` in `attachPatchData`, `ngb`
for defer blocks). Not on a Next or Nuxt page.

A framework counts as present only on a **fingerprint** it leaves: React keys, Next's
`__NEXT_DATA__` or `self.__next_f`, Vue's `__vue_app__`, Nuxt's `__NUXT__`,
`__NUXT_DATA__` or delay-hydration promise, Angular's `ng-version`. Element ids (`#__next`, `#root`, `#__nuxt`,
`#app`, plus `<html>`, `<body>` and its first 20 children) are only where to look. A page
with no fingerprint gets `appIdle` and returns `'appIdle'` without waiting for
`hydrationTimeout`. A page with a fingerprint is waited on; if it has not hydrated within
`hydrationTimeout`, `gotoReady` falls back to `appIdle`, returns
`'appIdle:after-hydration-timeout'` and adds a `playnium:gotoReady` annotation to the test,
e.g. `react: no hydration within 10000 ms (fingerprint: __NEXT_DATA__); fell back to
appIdle`. It shows in Playwright's HTML report (not yet in `@playnium/reporter`). The
annotation names no URL: paths can carry tokens (`/reset/<token>`).

| option | default | meaning |
|---|---|---|
| `readySignal` | — | selector or `() => boolean` evaluated in the page |
| `hydrationTimeout` | `10000` | max wait for a hydration signal before falling back |
| `appIdle` | — | options for the fallback |
| `waitUntil` | `'load'` | passed to `page.goto` |

Limits: Svelte/SvelteKit, Solid and Qwik have no detector — use `readySignal` or the data
attribute. SvelteKit marks its presence (a `__sveltekit_<hash>` global) but exposes no
hydrated signal: `hydrated` is module-local in `@sveltejs/kit` 3.5
(`src/runtime/client/client.js`), and Svelte 5 keeps its handlers under a `Symbol` and its
delegation roots in a module `Map`. So `gotoReady` returns `'appIdle'` on a SvelteKit page,
possibly before hydration (M1-S09). Angular: the root must be a mount point or one of `<body>`'s first 20
children; `getAllAngularRootElements` is not used (standalone apps do not install it);
clicks inside an `@defer` block that hydrates later are Angular's event replay's to keep,
not the detector's; an `ngh` that never goes (an Angular fragment no app hydrates) holds
`gotoReady` until `hydrationTimeout`, then it falls back and annotates; client-only routes
that load after bootstrap leave no `ngh` to wait on (Playwright's auto-waiting covers their
elements). Checked against real Angular 22 SSR (X-S09, `examples/frameworks` `/angular`): the
root has `__ngContext__` at once, a lazy `loadComponent` route keeps its `ngh` until its chunk
arrives, and `gotoReady` waits for it. With the Angular CLI's early event contract (inlined
whenever hydration replays events, the default), a click made before the route hydrates is
recorded and replayed once it hydrates and the app is stable: not lost, only late. Without it (a server that does
not inline the contract), the click is lost, as on React and Vue. The React heuristic scans the first 200 nodes
under the root; a page whose hydrated subtree starts deeper will fall back to `appIdle`.
A client-rendered app (no SSR) leaves no fingerprint until it mounts. With the default
`waitUntil: 'load'` an app mounted by its entry module has mounted by then. One that mounts
later, after something `appIdle` does not see (a dynamic `import()` such as a Module
Federation bootstrap, an MSW `worker.start()`, IndexedDB), is not waited for: `gotoReady`
returns `'appIdle'` before it mounts. Playwright's auto-waiting assertions and actions still
wait for its elements; for a synchronous read right after `gotoReady`, use `readySignal` or
the `data-playnium-ready` contract. A `gotoReady` called outside a running test (a script,
global setup) cannot annotate and just falls back. React sets `__reactContainer$` when `hydrateRoot()` is called,
before its `<Suspense>` boundaries hydrate, and React 19 drops (does not replay) a click on
a boundary that is still server HTML. So the React detector also waits for the boundaries
under the root (X-S08). React sets `__reactFiber$` when a hydration render reaches an
element, just before it commits, so "keyed" means "reached", not "committed": a render React
abandons after keying every element of a boundary would read as hydrated.

Covered: `examples/frameworks` checks real React 19 and Vue 3.5 SSR roots (X-S06), and a
React page whose button sits in a `lazy()` boundary that hydrates after the root
(`/react-suspense`). React's other markers (`$?` streaming, `$!` client render, `$~`
queued, `&` Activity) are unit-tested only.

Not covered:
- a boundary whose content is text only: text nodes carry no key, so it does not hold the page;
- elements React never keys inside a boundary's markers: another script's insertions, or the
  hidden `$ACTION_*` inputs React renders for a server-action `<form>`. `gotoReady` waits
  out `hydrationTimeout`, then falls back and annotates;
- a boundary that never hydrates (its chunk or data never comes): the same fallback;
- past the caps: the walk looks at the first 10,000 comments under the root (React's
  `<!-- -->` text separators count), 200 boundaries and 20,000 sibling nodes in all;
  anything later is not looked at;
- only the first React root found is checked: a second `hydrateRoot` island's boundaries are not;
- Next.js App Router and streaming SSR builds (their markers are unit-tested, not run). A plain (non-Next/Nuxt) SSR page has no fingerprint
before `hydrateRoot()`/`mount()`: if that waits on a dynamic `import()`, `gotoReady` returns
`'appIdle'` first.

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
  button is unhandled and `safeClick` waits. No `safeClick` eval runs against a real React
  app yet (the X-S08 page is where one belongs).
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
| `auth.expiry.statuses` | `[401, 403]` | Statuses of a page navigation that mean the session has expired. `[]` turns status detection off. `auth.expiry` is for `auth.login` only: a named role sets `roles.<name>.expiry`, and `auth.expiry` without `auth.login` is an error. |
| `auth.expiry.loginUrlPattern` | none | A navigation redirected to a URL matching this pattern (the full URL) means the session has expired. |
| `auth.roles` | none | Named roles, `{ [name]: { login, expiry? } }`, each signed in once per worker (see [Several roles](#several-roles-authroles-and-authas)). `auth.login` is the role `"default"`. |
| `auth.role` | `"default"` if `auth.login` is set, else none | The role the test signs in as. None: the test starts signed out. |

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

When the session expires mid-suite (M1-S02): a page navigation whose request carried every
session cookie (as the login set them) and got one of `expiry.statuses`, or was redirected
to `expiry.loginUrlPattern`, means the server has ended the session. Playnium then:

1. runs `login` once more, and that becomes the worker's session for later tests;
2. puts its cookies into the live context (`context.addCookies`);
3. repeats the navigation if it started as a GET and the page is still where the expired
   one left it, so the test's next auto-waiting step sees the signed-in page. The test's own
   `goto` already returned the 401 response: assert on the page, not on that status. A form
   POST is never repeated. The reload is noted as `reloading /path`, then `reloaded /path`
   once it has finished, or `the reload of /path did not finish: …` when another navigation
   replaced it. Navigating again while it is in flight can fail (see Limits).

It signs in again at most once per test. After that, only navigations that carry the new
session are judged, page by page (URL path):

- a page the new session loaded, then answered as signed out: the session expired again,
  and the test fails with `[playnium] auth: the session for role "default" expired again
  (GET /dashboard → 401) …`;
- a page the new session never loaded that answers as signed out (the 403 page the test
  expects, or the page that expired first, still 403): that is the app's answer, not an
  expiry. The test carries on.

Requests sent before the re-login are not judged. Each step is a `playnium:auth`
annotation on the test, with method and path only (no query string). A test that sets its
own `storageState` with `test.use()` is not watched, and no `login` runs for it.

Limits:

- Cookies only, unless you return a storage state: a token your app keeps in
  `localStorage` is not captured by an API login. IndexedDB and `sessionStorage` are
  never carried over.
- No cross-origin sign-in. `request` talks to your `baseURL`; a login that redirects
  through an identity provider on another origin needs you to drive it and return the state.
- The session is not reused across workers or across runs: each worker logs in once.
- Expiry is seen on page navigations only. An app that answers an expired session in
  `fetch`/XHR and shows its own message (or swallows the 401) is not detected; if it then
  redirects to its sign-in page, set `expiry.loginUrlPattern`.
- The first 401 or 403 a signed-in test meets costs one extra login, the proof that it is
  not an expiry. Set `expiry: { statuses: [401] }` (or `[]`) for suites with many such tests.
- A sign-out that ends the session on the server but leaves every session cookie in place,
  then answers 401 or redirects to `loginUrlPattern`, looks like an expiry: the test is
  signed in again. A sign-out that clears any of the session cookies is not.
- An app that rotates its session cookie (a new value on each response): before the
  re-login, expiry is still seen (cookie names are checked); after it, a second expiry is
  not, so the test is never failed for it.
- Playnium's reload is skipped if the page has started another navigation that Playwright
  has seen. A navigation the test or the page starts while the reload is in flight can lose
  to it: the test's `page.goto` then fails with "interrupted by another navigation", and a
  link the test clicks just then can be replaced. Before navigating again after an expiry,
  wait for something only the signed-in page shows
  (`await expect(page.locator('#user')).toBeVisible()`) or, when the page looks the same
  either way (a 403 the test expects), for the `reloaded /path` annotation. Wait for that
  annotation only after a `reloading /path` one: when no reload runs (a POST, a closed page,
  a page that has navigated since) it never comes. Playnium cannot make `page.goto` wait for
  its reload without patching Playwright (M1-S17).
- Path-only descriptions can still hold an id or a token that lives in the path
  (`/reset/<token>`); they appear in annotations and in the second-expiry error.
- Only cookies are put back into the live context; a session in `localStorage` (a storage
  state you return) applies from the next test.
- Only for contexts that start from the worker's session (Playwright's `context` and
  pages from it, and `authAs` pages). A context you create yourself is not watched.
- The first test of a worker that uses a role triggers that role's `login`, even if the
  test never opens a page.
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
- `test.use({ playnium: { auth } })` in a test file is deep-merged over the project's
  `playnium` (M1-S14), but a function such as `login` replaces the config's whole: see
  [the merge rule](#overriding-in-a-file-the-merge-rule).

#### Several roles: `auth.roles` and `authAs`

Give each role its own login. A test signs in as `auth.role`; `authAs(role)` opens a second
role beside it in the same test (M1-S03).

```ts
// playwright.config.ts
const signIn = (user: string) => async ({ request }) => {
  await request.post('/api/login', { data: { user, password: process.env.E2E_PASSWORD } });
};

export default defineConfig<{ playnium: PlayniumOptions }>({
  use: {
    playnium: {
      auth: {
        roles: { admin: { login: signIn('e2e-admin') }, user: { login: signIn('e2e-user') } },
        role: 'user', // the suite's default
      },
    },
  },
});
```

```ts
test('a user sees no admin panel', async ({ page }) => {
  await page.goto('/dashboard'); // signed in as user
});

test.describe('admin area', () => {
  test.use({ playnium: { auth: { role: 'admin' } } }); // merged over the config (M1-S14)
  test('sees the admin panel', async ({ page }) => { await page.goto('/dashboard'); });
});

test('an admin approves what a user submitted', async ({ page, authAs }) => {
  const admin = await authAs('admin'); // a Page in its own signed-in context
  await page.goto('/requests/new');    // the test's own role: user
  await admin.goto('/approvals');
});
```

| role matrix | `page` | `authAs('admin')` | `authAs('user')` |
|---|---|---|---|
| `role: 'user'` | user | admin, own context | user, own context |
| `role: 'admin'` | admin | admin, own context | user, own context |
| no `role`, no `login` | signed out | admin | user |

- Each role is signed in once per worker, the first time a test needs it, and has its own
  `expiry` handling (`roles.admin.expiry`). Its failures name it:
  `login for role "admin" failed: …`.
- An unknown role fails the test during setup (or the `authAs` call) with
  `[playnium] auth: unknown role "admn"; known roles: admin, user`.
- `auth.login` is shorthand for a role named `"default"`; it can sit beside `roles`, but not
  together with a `roles.default`.
- **Signing out is per test.** When a test ends and its context has lost a cookie the
  role's login set (the test signed out, and the app cleared the cookie), Playnium forgets
  that role's session: the role's next test signs in again, other roles keep theirs. A
  `playnium:auth` annotation says so. A sign-out in an `authAs` page counts the same way.
- `authAs` pages get the test's context options (Playwright applies `use` options such as
  `viewport` and `locale` to every context a test creates), the role's session, and
  Playnium's instrumentation. Playnium closes them after the test; `page.context()` gives
  you the context.

Limits:

- Roles share one browser per worker: their contexts are isolated (cookies, storage), the
  browser process is not.
- A sign-out the server records but that leaves the cookie in place is not seen at the end
  of the test. The expiry handling above treats the next 401 (or `loginUrlPattern`
  redirect) navigation as an expiry: in the signing-out test itself, which is then signed
  in again (see its Limits), or else in the role's next test, at the cost of that test's
  first response.
- Only a cleared cookie counts as a sign-out. A cookie with a new value (an app that
  re-issues its cookies on every response) keeps the session; a test that signs out and
  then signs in as someone else in the same context hands that session to the role's next
  test, so sign out last.
- A cookie from the login that expires during a test (a short `Max-Age`) looks like a
  sign-out: one extra login for that role's next test.
- A role chosen in a nested `describe` replaces the `playnium` value of the `describe`
  around it (only the project's value is merged in, see the merge rule below): set the
  roles in the config, or repeat them.
- The strict-mode explainer looks at the test's own context only, not at `authAs` pages.

#### Two-factor accounts: `totp(secret, options?)`

For an account that asks for a one-time code, compute it in your `login` from the account's
TOTP secret (the base32 `secret=` value of its `otpauth://` link, as shown when 2FA is set
up). RFC 6238, built on `node:crypto`; no dependency.

```ts
import { test, totp } from '@playnium/fixtures';

test.use({
  playnium: {
    auth: {
      login: async ({ request }) => {
        await request.post('/api/login', {
          data: { user: 'e2e-admin', password: process.env.E2E_PASSWORD, code: totp(process.env.E2E_TOTP_SECRET!) },
        });
      },
    },
  },
});
```

| option | default | meaning |
|---|---|---|
| `digits` | `6` | code length: 6, 7 or 8 |
| `period` | `30` | seconds per code |
| `algorithm` | `'sha1'` | `'sha1'`, `'sha256'` or `'sha512'`; most authenticator apps use SHA-1 |

The secret may be upper or lower case, with or without `=` padding, spaces or dashes.
`totp` reads no environment variable (you pass the secret) and its errors never quote the
secret. Treat the secret like a password: it signs in as that account for as long as it
exists. Limits: a code is valid for one period, so a login that runs across a period
boundary can send a code the server has just stopped accepting if it allows no skew; most
servers accept one step either side. RFC 6238 also lets a server refuse a code it has
already accepted: Playnium signs in once per worker, so several workers signing in to the
same 2FA account within one period send the same code, and a strict server accepts only
the first. Give each worker its own 2FA account (`isolation` gives you the worker's
namespace), or use a test server that tolerates reuse. HOTP and passkeys are not covered.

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

### Overriding in a file: the merge rule

A `test.use({ playnium: { ... } })` in a file or `describe` is **deep-merged** over the
project's `playnium` (M1-S14). Every Playnium fixture reads the merged value:

- Plain objects merge key by key, at any depth: `{ appIdle: { quietMs: 400 } }` keeps the
  config's `appIdle.ignore`.
- Anything else the file sets replaces the suite's value whole. That includes arrays:
  `{ appIdle: { ignore: [] } }` clears the list, it does not add to it. It also includes
  functions, RegExps and class instances.
- A key set to `undefined` still wins, so a file can switch a suite setting off:

```ts
test.describe('signed out', () => {
  test.use({ playnium: { auth: undefined } }); // keeps appIdle.ignore, drops the sign-in
  test('login page', async ({ page }) => { /* ... */ });
});
```

Limits, all from how Playwright passes options:

- "The project's `playnium`" is the config's `use.playnium`, or the project's own
  `use.playnium` when it has one. Playwright merges `use` only one key deep, so a
  project-level `playnium` replaces the config-level one: repeat shared settings there.
- Only the project value is merged in. When both a file's top level and a `describe` inside
  it set `playnium`, the inner value replaces the outer one, as with any Playwright option.
- The `playnium` fixture itself still holds the value this test set, unmerged. Read
  settings through the Playnium fixtures, not from `playnium` directly.
- `test.use({ playnium: undefined })` falls back to the project value, as `undefined` does
  for any Playwright option: it cannot clear everything. Set the keys you want off instead.

## What runs in your page

`@playnium/fixtures` injects one script with `addInitScript`, on the test's `context`
when it is created: every page of that context gets it, the `page` fixture's and any from
`context.newPage()`. A test that uses nothing that needs a browser (no `page`, `context`,
`browser`, `appIdle`, `gotoReady` or `authAs`; an API-only test that uses `request`) launches none.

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
