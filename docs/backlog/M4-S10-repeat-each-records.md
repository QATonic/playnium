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

- [x] Unit test: two repetitions, first `unexpected`, second `expected` → `totals.failed === 1`, `totals.passed === 1`, one cluster
  (`test/repeat.e2e.test.ts`, a real `--repeat-each=2` run, plus a second always-passing test: totals
  `{ passed: 3, failed: 1 }`, one cluster of count 1; red on the old reporter first, commit c1336eb)
- [x] Unit test: flake score sees a mixed-outcome run as one flaky event for that test id
  (`test/analyze.test.ts`, "repetitions: …": score 1, one run seen, trend `~`)
- [x] `check-eval.mjs` can then run on a `--repeat-each` run; switch `eval:stress` to the Playnium reporter + `check-eval.mjs` and drop `--reporter=dot` (floor scales with the repeat count)
  (`check-eval.mjs --repeat-each=N`; stress: `[eval] PASS (--repeat-each=3) — 177 expected outcomes, … 18 naive failures matched`;
  `--repeat-each=4` on the same summary fails both floors)
- [x] README Limits: remove the repeat-each caveat (the reporter README never had one; the caveat lived in
  CLAUDE.md, the demo README, `docs/testing.md` and the `ci.yml` comment, all updated; the reporter README
  gains a `--repeat-each` paragraph)
- [x] `pnpm gate` green (107 + 109 unit tests, eval 59/59; `eval:stress` 177/177 through `check-eval`)

## Out of scope

Retries (`attempts`) — they already work and stay one record.

## Notes

- Branched from `story/M4-S03` (PR #33, approved, not merged when this started): both change
  `onTestEnd`. Retarget to `main` once #33 merges.
- `repeatEachIndex` is set only when the project's `repeatEach` is above 1, so ordinary runs
  write the same records as before.
- A cluster's `tests` now lists each test once while `count` counts failing repetitions; for
  a run without `--repeat-each` both are what they were.
- The stress run goes through `scripts/stress.mjs`, which sets `PLAYNIUM_EVAL_STRESS=1`: the
  config then writes `playnium-report-stress/`, `test-results-stress/eval-report.json` and
  `.playnium/stress-history.jsonl`. The gate's report and the cached flake history are left
  alone (cold review: the window would otherwise have held 10 CI jobs, not 20).
- AC 1 says "unit test"; its evidence is an e2e test (a real Playwright run), which also
  covers the reporter's keying. The flake-score cases are plain unit tests.
- Bench (`docs/performance.md`): P-2 `onTestEnd` 2.2–2.6 µs per test, analysis of 20 runs of
  4,500 records 8–10 ms (was 7–8), `renderHtml` under 1 ms.
