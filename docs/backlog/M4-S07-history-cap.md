---
id: M4-S07
title: History pruning and size cap
module: 4
epic: report
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Append-only history grows without bound. At 5,000 tests × 100 runs it is ~50 MB and read
time dominates `onEnd` (performance.md, P-4).

## Scope

Option `history: { maxRuns = 200, maxBytes = 50_000_000 }`. On `onEnd`, if either is
exceeded, rewrite the file keeping the newest `maxRuns` — the one documented exception to
"never rewrite", done atomically (temp + rename) and logged once. `read()` streams lines
from the end rather than reading the whole file.

## Acceptance criteria

- [x] Bench: `read(20)` on a 50 MB file completes in ≤ 100 ms
- [x] Prune keeps exactly the newest `floor(0.9 × maxRuns)` (decision 3 below; was "exactly `maxRuns` newest"), preserves order, and is atomic (test kills the process mid-write with a fault-injection flag and verifies the file is either old or new, never partial)
- [x] README: the exception to append-only is documented
- [ ] `pnpm gate` green

## Notes

- **Human decisions (2026-12-14):**
  1. On by default: `history: { maxRuns: 200, maxBytes: 50_000_000 }`, 0 = no cap. PRD 04's
     "History is never rewritten" criterion needs rewording; proposed in the PR, the PRD is
     the human's.
  2. Fit both caps, keep the window: drop the oldest runs until both caps fit, never below
     the runs the report reads (`max(window, 10)`); if those alone are over `maxBytes`, keep
     them and say so.
  3. Headroom: past a cap, cut to 90% of it, so a full rewrite is about once every 20 runs
     instead of every run. Criterion 2 reworded to match.
  4. Base: stacked on `batch/M4-S02-M-D`, as PR #43 was still open when the plan was approved.
- **New public surface:** option `history`; `HistoryStore.prune(options)` returning
  `PruneResult | null` (`HistoryStore` is exported); types `PruneOptions`, `PruneResult`.
  `tail.ts` is internal, not exported.
- **Fault injection without a flag in `src`:** `test/prune.atomic.test.ts` runs `prune` in a
  child process whose test-only preload patches `fs.writeSync`/`fs.renameSync` (and
  `syncBuiltinESMExports`) to kill the process mid-write, before the rename and after it,
  printing a marker so a test cannot pass on an earlier crash. The story asked for a flag;
  this keeps test hooks out of shipped code.
- **No-op proofs:** before the implementation, all four atomic tests and the e2e prune case
  failed (the mid-write and before-rename cases passed vacuously at first, which is why the
  marker was added). With `rewrite` writing the history in place instead of a temp file
  and a rename, the mid-write, before-rename and after-rename cases fail.
- **Bench** (manual, Windows 11, generated 50 MB files, median of 15, two runs):
  - `read(20)` takes 19.5–22.0 ms at 200 runs × 1,300 tests, and 51.4–56.6 ms at 100 runs × 2,600 tests;
  - the whole-file reader took 94.8–118.4 ms;
  - the check under the caps takes 33–45 ms;
  - one prune takes 68–128 ms.
  - The bench script is in the PR.
- **Pruning works on lines:** they are copied byte for byte, so newer-schema and torn lines are
  kept, and nothing is parsed. When the size alone is over `maxBytes`, the run count is not
  scanned.
- **Cold review (MERGE WITH NITS, no BLOCK):**
  - FLAGs fixed: the prune types are re-exported; `fsync` before the rename (the test proves a
    killed process, the fsync covers a power loss); the bench script and the PRD 04 rewording
    go in the PR body.
  - NITs fixed: a start-up warning when `maxRuns` is not above the runs read; `.tmp-prune-*`
    in `.gitignore`; the footer names the caps; the README says a floor over `maxBytes` with
    nothing older to drop stays silent; the floor counts lines; a symlinked history becomes a
    file; the 100-runs estimate assumes P-8's 100 bytes per test.
  - NITs left: the size is read twice (`statSync`, then `fstat`), harmless with one writer; a
    `.tmp` left by a killed run is cleaned only by the same pid.
- **Out of scope:** `has()` (the M4-S01 `once` path) still reads the whole file; it runs only for a
  named run.
