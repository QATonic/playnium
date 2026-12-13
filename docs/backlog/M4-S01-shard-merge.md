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

- [ ] Unit test: 3 shard records with disjoint tests → one record with all tests, totals summed, `durationMs` = max
- [ ] Unit test: same test id in two shards (retry across shards) → attempts concatenated, outcome from the later record
- [ ] Idempotent: running merge twice with the same inputs appends one line, not two (dedupe on `runId`)
- [ ] CI workflow example in README using `actions/upload-artifact` + `download-artifact` + merge
- [ ] `pnpm gate` green
