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

- [ ] Bench: `read(20)` on a 50 MB file completes in ≤ 100 ms
- [ ] Prune keeps exactly `maxRuns` newest, preserves order, and is atomic (test kills the process mid-write with a fault-injection flag and verifies the file is either old or new, never partial)
- [ ] README: the exception to append-only is documented
- [ ] `pnpm gate` green
