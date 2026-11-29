# flaky-demo — the Playnium eval harness

A zero-dependency app where each page reproduces one verified Playwright pain point.
`tests/naive.spec.ts` uses plain Playwright and is expected to fail; `tests/playnium.spec.ts`
uses Playnium fixtures and must pass. `pnpm eval` enforces that contract.

| page | pain point | why plain Playwright breaks |
|---|---|---|
| `/hydration` | SSR hydration gap | button is enabled 1500 ms before its handler attaches; the click lands in limbo. **Known flaky under load:** the 1500 ms timer starts while the page parses, so at `--workers=8` the naive click sometimes lands after hydration (3/15 red, 2026-11-30). X-S04 gates it on the first click instead |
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
pnpm eval
open examples/flaky-demo/playnium-report/index.html
```

Add a scenario with `/add-demo-scenario` in Claude Code. A new scenario's failure window
must open on an event the test causes, never on a timer started at page load, and it must
fail 10/10 at `--workers=8` (see `docs/testing.md`, Layer 2).

`--repeat-each` and `-g` change the number of expected outcomes, so `scripts/check-eval.mjs`
(which requires at least 32) only gives a meaningful verdict on a full, unfiltered run.
