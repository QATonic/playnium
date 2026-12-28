---
id: M4-S15
title: The report's current run is the one that just ran, not the last history line
module: 4
epic: history
status: review
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Ticket R04 of the external review of 0.1.0, reproduced. Run A, then B, then A again with A's
`PLAYNIUM_RUN_ID`: the third report lists A's failed test but shows B's failure cluster.
`append` rightly skips the duplicate, then `onEnd` treats the last history line as the current
run for clusters and quarantine, while the failed list uses the run in memory. From the code,
two runs writing one history file at the same time can hit the same mistake with no reused
ID, when the other run's line lands between this run's append and its read. That case has not
been reproduced.

## Scope

- Clusters and the quarantine section take the current run from memory, and other runs from
  history (every stored run except the one with this `runId`).
- Flake scores and trends use each stored run once, as today.
- When a run is not appended because its ID exists, the report says it is a replay and that
  trends include runs recorded after it.
- If the stored run with that ID has different results, say so on stderr. The stored line stays.
- The exported signatures of `failureClusters`, `flakeScores` and `summary` do not change.

## Acceptance criteria

- [x] A → B → A: clusters, failed list, counts and locator all belong to A in the HTML, the job summary and `summary.json`. Red on 0.1.0: B's cluster
- [x] A → B → A leaves one line for A in history and does not change any flake score
- [x] A → A; a passing A after a failing B (no clusters); and a B whose failure is quarantined are covered
- [x] The replayed run being older than the window, or pruned, never shows another run's failure
- [x] A line appended by another run between this run's append and read does not become the current run (unit test that injects the line)
- [x] The same ID with different results is reported on stderr and the stored line is unchanged
- [x] README's `PLAYNIUM_RUN_ID` section says what a replay shows
- [x] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Locking the history file, or merging concurrent CI caches (documented limit).

## Notes

- Both cases are reproduced by the red tests in `test/replay.test.ts`, the two-writers race
  included.
- **Quarantine section:** what failed in this run comes from memory; its trends and "ready to
  release" stay on the stored runs, in stored order. Moving a replayed old pass to the end would
  make a test look ready although one of its last 10 runs failed.
- "Different results" compares each test's outcome and error signature, not durations or
  attempts. A line written by a newer reporter is not compared.
- **Cold review (2026-12-28):** no blockers; 1,500 fuzzed normal runs identical to `main`. Fixed: a
  malformed stored line crashed the comparison, the quarantine section was entries × tests, and a
  test id could start a CI log line of its own (the M4-S11 lines too). Tests added for what its
  mutants got past.
- Found, not fixed: a line whose `tests` is not a list, among the runs the report reads, makes
  `onEnd` throw. Older than this story.
- **Gate (2026-12-28, Windows, steps one by one):** 174 + 271 + 6 unit tests; eval 105 expected,
  0 unexpected; stress 315 expected, 0 unexpected; frameworks 16 and 48.
- **Bench:** P-3 alternating with `main`, three runs each on a busy machine: median 2,190 ms here,
  2,160 ms on `main`. No difference beyond noise, but both above the 2,000 ms budget at that
  moment; the same machine measured 964 ms earlier that day.
- No eval in `flaky-demo`: this is reporter-only, and the tests drive the real reporter and files.
