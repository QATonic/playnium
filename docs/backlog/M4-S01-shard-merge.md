---
id: M4-S01
title: playnium merge — combine per-shard history and summaries
module: 4
epic: ci
status: in-progress
size: M
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Sharded CI yields one `history.jsonl` and one `summary.json` per shard. Flake scores
computed per shard are wrong (a test only ever runs on one shard, so history is sparse).

## Scope

**First, try Playwright's own merge (review 2026-11-30).** With `reporter: [['blob']]` on
each shard, `npx playwright merge-reports --reporter=@playnium/reporter ./all-blob-reports`
replays every shard's events into one reporter instance, so a single `onEnd` writes one
`RunRecord` for the whole CI run. If that covers the acceptance criteria below, ship it as
documentation plus a CI recipe and **drop the custom command** (improve Playwright, don't
replace it). Build the command below only for what `merge-reports` cannot do (e.g. merging
`history.jsonl` files produced without blob reports), and say why in the PR.

Fallback: `npx playnium merge <dir...> --out .playnium/` (bin in `@playnium/reporter`): reads each
shard's last history line, merges `tests[]` into one `RunRecord` keyed by `runId` from
`PLAYNIUM_RUN_ID` env (defaults to CI run id), appends once, regenerates HTML + summary.

## Acceptance criteria

- [x] Unit test: 3 shard records with disjoint tests → one record with all tests, totals summed, `durationMs` = max
  (`test/merge.e2e.test.ts`: three real blob shards through `merge-reports`; `durationMs` is
  Playwright's merged span, see Notes)
- [x] Unit test: same test id in two shards (retry across shards) → attempts concatenated, outcome from the later record
  (`merge.e2e.test.ts`: a re-run shard whose blob Playwright replays first; attempts in time
  order; per the human decision below, fail-then-pass is `flaky`, not the later outcome alone)
- [x] Idempotent: running merge twice with the same inputs appends one line, not two (dedupe on `runId`)
  (`merge.e2e.test.ts` merges twice; `store.test.ts` covers the store)
- [x] CI workflow example in README using `actions/upload-artifact` + `download-artifact` + merge
- [ ] `pnpm gate` green

## Notes

- **Playwright's merge covers it; no `playnium merge` command.** `merge-reports` replays every
  blob into one reporter instance, so one `onEnd` writes one `RunRecord`. The fallback (merging
  `history.jsonl` files written without blobs) is not built: each shard already appended its
  own line, and the history is append-only, so merging them would mean rewriting it.
- Reporter changes: `PLAYNIUM_RUN_ID` (opt-in; control characters removed, trimmed, at most
  200 characters) names the run. `HistoryStore` is exported: `append(run, { once })` now
  takes an option and returns whether it appended; with `once` it skips a `runId` already in
  the file (the file is read only then). Public API change, flagged in the PR. `startedAt`
  comes from Playwright's `FullResult.startTime` (under `merge-reports` the first shard's
  start, not the merge time). Attempts are kept in time order.
- **Human decisions (2026-12-13):** (1) a test that failed in one blob and passed in a later
  one (a re-run shard job) is `flaky`, like a retry-to-pass, instead of taking the later
  outcome only; a pass followed by a failure stays `unexpected`. (2) The README recipe keeps
  `PLAYNIUM_RUN_ID = run id + hash of the blobs`: a re-run shard adds a line, and the other
  shards' tests are counted twice in it (documented), rather than dropping the re-run's results.
- Red first: the two-blob e2e test was run before the outcome logic existed and failed with
  `actual: 'unexpected'` vs `expected: 'expected'` (the first-try blob, replayed last, won);
  it was committed with the implementation, not in the red commit.
- **Deviation, `durationMs`:** Playwright's merged `duration` is the span from the first
  shard's start to the last shard's end, not the largest shard duration. With shards that
  start together the two are about equal; the span is the run's real wall time. Kept as is.
- **Deviation, "defaults to CI run id":** that default belonged to the fallback command. As a
  default for every run it would drop a re-run attempt of an unsharded job (the classic
  flake signal), so `PLAYNIUM_RUN_ID` stays opt-in. The README recipe derives it from the
  run id and a hash of the blobs: re-running only the merge job is a no-op, a re-run shard is
  a new line.
- The GitHub recipe is checked by the e2e test's equivalent steps, not run in this repo's CI.
- New environment variable `PLAYNIUM_RUN_ID`: public surface, flagged in the PR.
