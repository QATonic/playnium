# flaky-demo — the Playnium eval harness

A zero-dependency app where each page reproduces one verified Playwright pain point.
`tests/naive.spec.ts` uses plain Playwright and is expected to fail; `tests/playnium.spec.ts`
uses Playnium fixtures and must pass. `pnpm eval` enforces that contract.

| page | pain point | why plain Playwright breaks |
|---|---|---|
| `/hydration` | SSR hydration gap | button is enabled 1500 ms before its handler attaches; the click lands in limbo |
| `/busy-network` | `networkidle` never settles | an SSE stream stays open and a heartbeat polls every 300 ms |
| `/duplicates` | strict-mode violation | an off-canvas mobile drawer duplicates the desktop "Save" button (note: `display:none` would *not* reproduce it — role locators skip hidden elements) |

```bash
pnpm install
pnpm --filter @playnium/example-flaky-demo exec playwright install chromium
pnpm eval
open examples/flaky-demo/playnium-report/index.html
```

Add a scenario with `/add-demo-scenario` in Claude Code.
