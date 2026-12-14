---
id: X-S03
title: Performance — benchmark harness that enforces performance.md budgets
module: 4
epic: performance
status: todo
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

- [ ] Each P-n has a benchmark and a budget constant read from `performance.md`'s table (parsed, so the doc stays the source)
- [ ] CI runs `pnpm bench --check` on a nightly schedule (not on PR — too noisy on shared runners)
- [ ] Results table printed in markdown for pasting into PRs
- [ ] `pnpm gate` unchanged (bench is not part of gate)

## Notes

- **From X-S10 (2026-12-14), proposed, not yet in Scope:** add worst-case `redact()` lines as a
  bench input (the four shapes in `packages/reporter/test/redact.test.ts`, `WORST_CASE`, at
  4,000 characters, the `MAX_ERROR_LINE` cut). Since X-S10 the unit suite checks only that
  `redact` scales linearly; nothing bounds its absolute cost, so a linear rule 100x slower
  passes the gate. The old wall-clock limit was 20 ms per call. Budget is a human decision.
