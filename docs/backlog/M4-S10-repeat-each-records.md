---
id: M4-S10
title: Reporter — keep --repeat-each repetitions apart instead of overwriting them
module: 4
epic: history
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

`TestRecord.id` is `project::file::titlePath`, so the repetitions of one test under
`--repeat-each` share a record: `attempts` are concatenated and `outcome` is overwritten by
whichever repetition finished last. A repetition that failed before a later one passed
disappears from `totals`, `summary.json` and the clusters. Found while building X-S04: the
stress run could not use `summary.json` (or `check-eval.mjs`) as its verdict, so it relies on
Playwright's exit code with `--reporter=dot`. The same collision would hide flakes in any
partner suite that uses `--repeat-each` to hunt them, which is exactly when the report
matters most.

## Scope

- One record per repetition: include `test.repeatEachIndex` (from `TestResult`/`TestCase`)
  in the record, and make totals and clusters count repetitions.
- Flake scoring treats repetitions within one run as extra samples of the same test (a mix
  of pass and fail within a run is a flaky event), not as different tests.

## Acceptance criteria

- [ ] Unit test: two repetitions, first `unexpected`, second `expected` → `totals.failed === 1`, `totals.passed === 1`, one cluster
- [ ] Unit test: flake score sees a mixed-outcome run as one flaky event for that test id
- [ ] `check-eval.mjs` can then run on a `--repeat-each` run; switch `eval:stress` to the Playnium reporter + `check-eval.mjs` and drop `--reporter=dot` (floor scales with the repeat count)
- [ ] README Limits: remove the repeat-each caveat
- [ ] `pnpm gate` green

## Out of scope

Retries (`attempts`) — they already work and stay one record.
