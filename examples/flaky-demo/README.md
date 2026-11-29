# flaky-demo — the Playnium eval harness

A zero-dependency app where each page reproduces one verified Playwright pain point.
`tests/naive.spec.ts` uses plain Playwright and is expected to fail; `tests/playnium.spec.ts`
uses Playnium fixtures and must pass. `pnpm eval` enforces that contract.

| page | pain point | why plain Playwright breaks |
|---|---|---|
| `/hydration` | SSR hydration gap | the button is enabled before its handler attaches; the page hydrates only 300 ms after the pointer first reaches it, so the click that brings the pointer there lands in limbo. `?hydrate=on-load` hydrates 2 s after `load` instead, for the `gotoReady` case, which never interacts first |
| `/busy-network` | `networkidle` never settles | an SSE stream stays open and a heartbeat polls every 300 ms |
| `/duplicates` | strict-mode violation | an off-canvas mobile drawer duplicates the desktop "Save" button (note: `display:none` would *not* reproduce it — role locators skip hidden elements) |
| `/login`, `/dashboard` | per-test UI login | `/api/login` takes a fixed 700 ms; three tests that sign in through the form pay for it three times. `/api/_stats` counts login calls per user |
| `/api/items`, `/api/tenants` | shared backend state | rows live per tenant (`X-Tenant` header); without the header every worker writes to one shared tenant and sees the others' rows. `/api/_stats` counts tenant creation and cleanup |

Two more pages have no plain-Playwright counterpart. They check that the page under test
cannot break Playnium's own instrumentation (story X-S02):

| page | what the app does | what must still hold |
|---|---|---|
| `/fetch-replaced` | swaps `window.fetch` after load for a copy taken from an iframe | `appIdle` still waits for the app's request |
| `/foreign-global` | owns `window.__playnium` itself (`?clobber=1` assigns it from page code) | `appIdle` returns at once instead of throwing or waiting on the page's never-ending request |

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
| `/hydration` | the pointer reaching the page (`pointerover`, produced by the click's own hover) schedules hydration 300 ms later; the page never hydrates on its own | the naive test clicks once, and that click's hover *is* the trigger. Residual dependency: a stall of more than 300 ms between Playwright's hover and its mouseup. A plain-Playwright case in `playnium.spec.ts` checks the premise on every run (`__demo.firstInteraction()` and zero items), so a stall shows up as a red eval, never as a silent pass. The `?hydrate=on-load` variant keeps a load timer, used only by `gotoReady`, which waits for the attribute and so cannot be broken by timing |
| `/busy-network` | an SSE stream that never closes | `networkidle` needs 500 ms with no connections; slower machines don't close the stream |
| `/login` | each login waits 700 ms on the server | three logins cost ≥ 2,100 ms however fast the client is |
| `/api/items` (shared tenant) | the naive test writes in a fixed order to the shared tenant | other tests only ever add rows to it, never remove them |
| `/duplicates` | two "Save" buttons exist in the static HTML | nothing is timed |

The hydration trigger is `pointerover`, not `pointerdown`/`click`, and it makes no request:
a `document`-level click listener or a request would look like a handler or a reaction to
`safeClick`. `pointerover` fires on hover in every browser, so the scenario does not depend
on Chromium focusing buttons on click.

Every naive case declares the error it must fail with (`failsWith(...)` in `naive.spec.ts`).
`scripts/check-eval.mjs` matches each failure against it, because a `test.fail()` case
passes on *any* failure, including a broken scenario.

Add a scenario with `/add-demo-scenario` in Claude Code. A new scenario's failure window
must open on an event the test causes, never on a timer started at page load, and it must
fail 10/10 at `--workers=8` (see `docs/testing.md`, Layer 2).

`--repeat-each` and `-g` change the number of expected outcomes, so `scripts/check-eval.mjs`
(which requires at least 33) only gives a meaningful verdict on a full, unfiltered run.
`eval:stress` therefore uses Playwright's exit code and `--reporter=dot`; the Playnium
reporter merges repetitions into one record today (M4-S10).
