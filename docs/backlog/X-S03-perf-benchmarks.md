---
id: X-S03
title: Performance — benchmark harness that enforces performance.md budgets
module: 4
epic: performance
status: done
size: M
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

`performance.md` states budgets. Nothing measures them. Budgets without a benchmark are
opinions.

## Scope

`pnpm bench` → `scripts/bench/*.mjs`: (P-1) init-script page-load overhead on
`/busy-network` with and without the script, 20 loads each, median; (P-2) `onTestEnd` cost
with 5,000 synthetic `TestCase`/`TestResult` objects; (P-3) `renderHtml` at 5,000 tests;
(P-4) `HistoryStore.read(20)` at 50 MB; (P-5) `errorSignature` 10,000 calls. Writes
`bench-results.json`; a `--check` flag exits 1 when a budget is exceeded.

## Acceptance criteria

- [x] Each P-n has a benchmark and a budget constant read from `performance.md`'s table (parsed, so the doc stays the source)
- [x] CI runs `pnpm bench --check` on a nightly schedule (not on PR — too noisy on shared runners)
- [x] Results table printed in markdown for pasting into PRs
- [x] `pnpm gate` unchanged (bench is not part of gate)

## Notes

- **Human decision (2026-12-14):** bench P-1 to P-8. P-9 (`gotoReady` without a
  fingerprint), P-10 (no browser for API-only tests) and P-11 (stress) are asserted by the
  eval on every gate run, so the table marks them "enforced by the eval".
- **Layout:**
  - `scripts/bench/budgets.mjs`: the parser, `check` and `markdown`, all pure.
  - `scripts/bench/index.mjs`: the runner. Each bench runs as a child process with a fixed
    argv and no shell, and prints one JSON line.
  - The benches sit next to what they measure, run with tsx:
    - `packages/reporter/bench/budgets.bench.ts` (P-2, P-3, P-4, P-5, P-8), from `src`;
    - `examples/flaky-demo/bench/browser.bench.ts` (P-1, P-6, P-7), with the demo server on a
      free port and `@playnium/fixtures` from `dist` (`pnpm bench` builds first).
- **How each is measured:**
  - P-1: median load with the init script minus median load without, over 20 interleaved
    loads of each (3 warm-up loads).
  - P-6: from `/api/data` finishing to `appIdle` resolving.
  - P-7: median `safeClick` minus median `locator.click` on a hydrated page. All 22 clicks
    must land.
  - P-8: the history line of a 5,000-test run, per 100 tests.
- **Decided 2026-12-14: P-8 raised to 40 KB per 100 tests**, the record left as it is. The
  measurement that led to it:
- **Finding: P-8 was over budget.** 29.2 KB per 100 tests with typical names, against 10 KB.
  - A passing test's record is 267 bytes; 93 of those are key names, and `id` repeats
    project, file and title.
  - The budget cannot be met with this record shape. Whether to raise the budget or slim the
    record is a human decision; the record would need a schema change (M4-S09) and a story
    of its own. Not changed here.
  - With 40 KB, `--check` passes on every budget. The README's history-cap estimate now uses
    the measured 1.5 MB per 5,000-test run (about 34 runs in 50 MB), not the old budget.
- **Red first:** `scripts/bench/budgets.test.mjs` and `index.test.mjs` (12 tests, stub benches)
  were committed before the parser and the runner existed. They are not in the gate (the
  criterion says it stays unchanged); the nightly job runs them before the bench.
- **Cold review (DO NOT MERGE: story not done, P-8 decision open; no code BLOCK):**
  - FLAGs fixed:
    - the workflow's test step uses a glob, `"scripts/bench/*.test.mjs"`, the same on Node 22;
    - the benches get no `GITHUB_STEP_SUMMARY`, `PLAYNIUM_RUN_ID` or `PLAYNIUM_REPORT_URL`, so the
      reporter bench cannot write a job summary for its synthetic run;
    - P-1 checks that the init script is on the instrumented page and not the plain one;
    - P-7 checks that the init script is there and that every `safeClick` reports `mutation`;
    - P-3 measures the whole `onEnd` report: 20 runs, inline markdown, attachment links,
      1.07 MB. It was `renderHtml` on stripped history, 0.19 MB;
    - `performance.md` no longer says P-7 is breached: the bench owns that number now;
    - the demo's `tsconfig` includes `bench`;
    - `chromium.launch` is inside the `try`, so the server is always stopped;
    - each bench has a 15-minute timeout;
    - the runner's tests run on every PR in `ci.yml`, outside `pnpm gate`.
  - NITs fixed:
    - a non-finite value is `missing`, not 0;
    - an unknown `--only` id is a usage error (exit 2);
    - invalid bench JSON or a parser error exits 2, not 1.
  - NITs left:
    - bench stderr is printed when the bench ends, not live;
    - `freePort` has a close-then-bind race (it fails loudly);
    - P-5 uses the 32-entry corpus, not the 4,000-character worst case.
- **The workflow cannot run before merge.** After merge, the first real check is a
  `workflow_dispatch` run from the Actions tab.
- **From X-S10 (2026-12-14), proposed, not yet in Scope:** add worst-case `redact()` lines as a
  bench input (the four shapes in `packages/reporter/test/redact.test.ts`, `WORST_CASE`, at
  4,000 characters, the `MAX_ERROR_LINE` cut). Since X-S10 the unit suite checks only that
  `redact` scales linearly; nothing bounds its absolute cost, so a linear rule 100x slower
  passes the gate. The old wall-clock limit was 20 ms per call. Budget is a human decision.
