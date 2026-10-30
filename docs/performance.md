# Performance budgets

**Last reviewed:** 2026-10-30 · **Enforced by:** `pnpm bench --check` (X-S03), nightly CI

Playnium must never be the reason a suite got slower. Budgets are numbers; each has a
benchmark. `scripts/bench` parses the table below, so this file is the source of truth.

<!-- bench:table -->
| id | what | budget | measured on |
|---|---|---|---|
| P-1 | init-script overhead per page load | ≤ 2 ms median | `/busy-network`, 20 loads, Chromium headless |
| P-2 | `onTestEnd` per test | ≤ 1 ms median | 5,000 synthetic results |
| P-3 | `renderHtml` at 5,000 tests | ≤ 2,000 ms; output ≤ 2 MB | fixture `RunRecord` |
| P-4 | `HistoryStore.read(20)` at 50 MB | ≤ 100 ms | generated file |
| P-5 | `errorSignature` | ≤ 50 µs per call | 10,000 calls, mixed corpus |
| P-6 | `appIdle` resolution latency after last request | ≤ `quietMs` + 60 ms | `/busy-network` |
| P-7 | `safeClick` overhead on a live click | ≤ 30 ms beyond `locator.click` | `/hydration` after hydration |
| P-8 | history file growth | ≤ 10 KB per 100 tests per run | measured from `history.jsonl` |
<!-- /bench:table -->

## Design rules that keep us inside budget

- **Init script does no work on the hot path.** Counters increment; nothing allocates per
  mutation beyond the integer. `MutationObserver` filters are a few comparisons. No
  per-request objects beyond the Map entry, removed on completion.
- **`onTestEnd` is O(1).** Push a status, add a duration, compute one signature. All
  cross-test analysis lives in `onEnd`.
- **`onEnd` reads a window, not the file.** M4-S07 makes `read()` tail the file.
- **HTML is text, not a framework.** No bundled JS; the report is a string template.
  Attachments are linked, not embedded (M4-S04).
- **Polling intervals are explicit.** `waitForFunction` polling is 25–50 ms; never tighter.

## How to bench a change

```bash
pnpm bench            # prints a markdown table
pnpm bench --check    # exits 1 on any budget breach
```

Paste the table into the PR when a story touches `initScript.ts`, `safeClick.ts`,
`appIdle.ts`, `reporter/src/index.ts`, `store.ts`, `html.ts`, or `signature.ts`.

## Known costs we accept

- `gotoReady`'s React detector scans up to 200 nodes once per navigation (~0.3 ms).
- The strict-mode explainer re-resolves each candidate locator on failure only.
- `gitInfo()` shells out once per run when CI env vars are absent (~10 ms).
