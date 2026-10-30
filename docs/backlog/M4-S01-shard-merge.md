---
id: M4-S01
title: playnium merge — combine per-shard history and summaries
module: 4
epic: ci
status: todo
size: M
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Sharded CI yields one `history.jsonl` and one `summary.json` per shard. Flake scores
computed per shard are wrong (a test only ever runs on one shard, so history is sparse).

## Scope

`npx playnium merge <dir...> --out .playnium/` (bin in `@playnium/reporter`): reads each
shard's last history line, merges `tests[]` into one `RunRecord` keyed by `runId` from
`PLAYNIUM_RUN_ID` env (defaults to CI run id), appends once, regenerates HTML + summary.

## Acceptance criteria

- [ ] Unit test: 3 shard records with disjoint tests → one record with all tests, totals summed, `durationMs` = max
- [ ] Unit test: same test id in two shards (retry across shards) → attempts concatenated, outcome from the later record
- [ ] Idempotent: running merge twice with the same inputs appends one line, not two (dedupe on `runId`)
- [ ] CI workflow example in README using `actions/upload-artifact` + `download-artifact` + merge
- [ ] `pnpm gate` green
