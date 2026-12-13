# flaky-demo — the Playnium eval harness

A zero-dependency app where each page reproduces one verified Playwright pain point.
`tests/naive.spec.ts` uses plain Playwright and is expected to fail; `tests/playnium.spec.ts`
uses Playnium fixtures and must pass. `pnpm eval` enforces that contract.

A third project, `api-only` (`tests/api-only.spec.ts`), runs with a browser executable path
that does not exist. Its tests use Playnium's `test` but only `request` and page-free
fixtures, so they must pass without launching a browser (story M1-S15, budget P-10); one
expected-failure case asks for `page` and must fail to launch, which proves the path really
is broken.

A fourth project, `suite-options` (`tests/suite-options.spec.ts`), sets `playnium.auth`
and `appIdle.ignore` at project level. Its files override `playnium` with `test.use()` and
must keep the keys they do not set, or switch one off explicitly (story M1-S14).

| page | pain point | why plain Playwright breaks |
|---|---|---|
| `/hydration` | SSR hydration gap | the button is enabled before its handler attaches. With `?key=…` the server holds the hydration "bundle" until the test releases it (`POST /api/hydration/release?key=…`) and sends it 300 ms later, so a click before the release lands in limbo. Without a key the page hydrates 2 s after `load`, for the `gotoReady` case, which never interacts first |
| `/busy-network` | `networkidle` never settles | an SSE stream stays open and a heartbeat polls every 300 ms |
| `/duplicates` | strict-mode violation | an off-canvas mobile drawer duplicates the desktop "Save" button (note: `display:none` would *not* reproduce it — role locators skip hidden elements). The explainer eval triggers it in a nested Playwright run and checks the attached `playnium-strict-mode.md` |
| `/login`, `/dashboard` | per-test UI login | `/api/login` takes a fixed 700 ms; three tests that sign in through the form pay for it three times. `/api/_stats` counts login calls per user |
| `/api/_expire?user=…`, `/account`, `/forbidden` | session expiring mid-suite | a session is a server-side token; `POST /api/_expire?user=U` ends U's sessions, so the next page load with the old cookie gets a 401 (`/dashboard`) or a redirect to `/login` (`/account`). `/forbidden` answers 403 to any signed-in user, the case that is not an expiry (M1-S02) |
| roles, `/api/logout` | admin and user roles; signing out | users named `admin-…` are admins: `/dashboard` shows the role (`#role`) and, for admins only, `#admin-panel`. `POST /api/logout` ends the caller's session and clears its cookie, so a stored session reused after it gets a 401 (M1-S03) |
| `/api/login` for `2fa-…` users | two-factor login | the login also needs `code`, an RFC 6238 code for the demo secret `JBSWY3DPEHPK3PXP`, checked by the server with its own HMAC code (one step of clock skew either side). A password-only API login gets 401 (M1-S04) |
| `/api/items`, `/api/tenants` | shared backend state | rows live per tenant (`X-Tenant` header); without the header every worker writes to one shared tenant and sees the others' rows. `/api/_stats` counts tenant creation and cleanup |

Two more pages have no plain-Playwright counterpart. They check that the page under test
cannot break Playnium's own instrumentation (story X-S02):

| page | what the app does | what must still hold |
|---|---|---|
| `/fetch-replaced` | swaps `window.fetch` after load for a copy taken from an iframe | `appIdle` still waits for the app's request |
| `/foreign-global` | owns `window.__playnium` itself (`?clobber=1` assigns it from page code) | `appIdle` returns at once instead of throwing or waiting on the page's never-ending request |

These pages reproduce Playnium's own bugs from the 2026-11-30 review (stories M1-S11,
M1-S12, M1-S13). Plain Playwright doesn't have them (it clicks once, has no `ignore` list and
no hydration detection), so they have no naive case either:

| page | what the app does | what must still hold |
|---|---|---|
| `/double-submit?key=…` | the Pay handler sends an order beacon 2 s after the click and changes no DOM; `/api/orders?key=…` counts orders | `safeClick` clicks once (`reaction: 'handled'`) and exactly one order arrives |
| `/busy-dead` | a button with no handler next to a clock that ticks every 100 ms | `safeClick` throws `no handler attached` instead of reading the clock as a reaction |
| `/long-poll` | opens a long-poll during load (`/api/longpoll`, held 30 s) before the data request (~800 ms) | `appIdle({ ignore: ['/api/longpoll'] })` returns once the data is in; without the pattern it times out (story M1-S12) |
| `/plain-app?id=app|root` | a hand-written page that mounts into `#app` (or `#root`), no framework | `gotoReady` returns `'appIdle'` within `quietMs` + 1 s of `load` (P-9); it used to wait the 10 s `hydrationTimeout` (M1-S13) |
| `/fingerprint?fw=next|nuxt[&hydrate=1]` | server-rendered Next or Nuxt markup with its fingerprint (`#__NEXT_DATA__`, `window.__NUXT__`); hydrates only with `hydrate=1`, once its data request answers | without `hydrate`, `gotoReady` waits `hydrationTimeout` and annotates the test; with it, returns `hydrated:react` / `hydrated:vue` (M1-S13) |

```bash
pnpm install
pnpm --filter @playnium/example-flaky-demo exec playwright install chromium
pnpm eval          # the contract
pnpm eval:stress   # the same suite, --repeat-each=3 --workers=8 (CI runs both)
open examples/flaky-demo/playnium-report/index.html
```

## Why each scenario is deterministic

A scenario must fail on plain Playwright every time, on a quiet laptop and on an
overloaded CI runner. So nothing that opens a failure window may be a timer started while
the page loads. Under load such a timer runs out before the test acts, and the naive case
passes. That happened to `/hydration` until X-S04: 3 of 15 runs red at `--workers=8`.

| scenario | what opens the failure window | why load cannot close it |
|---|---|---|
| `/hydration` | the server holds the hydration bundle until the test releases it, and the naive test releases only after its click | no handler can exist before the release, so the click is dead on any machine. A plain-Playwright case in `playnium.spec.ts` checks the premise on every run (not hydrated at the click, zero items after hydration). The keyless variant keeps a load timer, used only by `gotoReady`, which waits for the attribute and so cannot be broken by timing |
| `/double-submit` | the handler's beacon timer starts on the click | 2 s is far past `safeClick`'s 750 ms reaction window, so the old retrying `safeClick` always clicked again (three times) |
| `/busy-dead` | a clock that ticks from page load | nothing is waited for: the button has no handler at any time |
| `/long-poll` | the server holds `/api/longpoll` for 30 s | the eval's `appIdle` timeout is 2 s, so the long-poll is still open whatever the load; the data request is answered after a fixed 800 ms |
| `/plain-app` | nothing: the page never hydrates and has no fingerprint | the budget is measured from the page's own `load` event, and `appIdle` needs only 250 ms of quiet on a static page |
| `/fingerprint` | nothing without `hydrate=1`: the client never hydrates | the eval waits a 1.5 s `hydrationTimeout` it sets itself; with `hydrate=1` `gotoReady` waits for the fingerprint, so when the data request answers does not matter |
| `/busy-network` | an SSE stream that never closes | `networkidle` needs 500 ms with no connections; slower machines don't close the stream |
| `/login` | each login waits 700 ms on the server | three logins cost ≥ 2,100 ms however fast the client is |
| `/api/_expire` | the test ends the session itself, between two tests or inside one | no clock: the session is valid until the call and invalid after it, per user, so parallel workers never expire each other |
| `/api/items` (shared tenant) | the naive test writes in a fixed order to the shared tenant | other tests only ever add rows to it, never remove them |
| `/duplicates` | two "Save" buttons exist in the static HTML | nothing is timed |

Why `/hydration` is released by the test and not triggered from the page: a load timer
lost to slow page loads; `pointerover` is not only caused by the test (headless Chromium on
Linux fires it when the page appears under the idle virtual pointer, so on CI the click
landed on a hydrated button); and the page's own first `click` (X-S04) needed a
`document`-level click listener, which makes every element look handled to `safeClick`
(M1-S11). The release is a request from the test process, so it is not a request the page
makes, and the page has no click-type listener before hydration. The bundle is a `fetch`,
not a `<script src>`: a held script would hold the `load` event, and `goto` with it.

Every naive case declares the error it must fail with (`failsWith(...)` in `naive.spec.ts`).
`scripts/check-eval.mjs` matches each failure against it, because a `test.fail()` case
passes on *any* failure, including a broken scenario.

Add a scenario with `/add-demo-scenario` in Claude Code. A new scenario's failure window
must open on an event the test causes, never on a timer started at page load, and it must
fail 10/10 at `--workers=8` (see `docs/testing.md`, Layer 2).

`-g` changes the number of expected outcomes, so `scripts/check-eval.mjs` (which requires
at least 59) only gives a meaningful verdict on a full, unfiltered run. `--repeat-each=N`
is fine when you tell it N: the Playnium reporter keeps one record per repetition (M4-S10),
so `eval:stress` (`scripts/stress.mjs`) runs `check-eval.mjs --repeat-each=3`, which scales
both floors by 3. The stress run writes its own `playnium-report-stress/`,
`test-results-stress/` and `.playnium/stress-history.jsonl`, so it never overwrites the
gate's report or puts repeated runs into the flake history; extra arguments go to Playwright.
