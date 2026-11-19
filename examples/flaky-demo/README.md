# flaky-demo — the Playnium eval harness

A zero-dependency app where each page reproduces one verified Playwright pain point.
`tests/naive.spec.ts` uses plain Playwright and is expected to fail; `tests/playnium.spec.ts`
uses Playnium fixtures and must pass. `pnpm eval` enforces that contract.

| page | pain point | why plain Playwright breaks |
|---|---|---|
| `/hydration` | SSR hydration gap | button is enabled 1500 ms before its handler attaches; the click lands in limbo |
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

Add a scenario with `/add-demo-scenario` in Claude Code.
