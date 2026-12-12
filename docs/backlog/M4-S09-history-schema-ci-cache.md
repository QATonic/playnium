---
id: M4-S09
title: History schema version and CI persistence that works out of the box
module: 4
epic: history
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Two gaps found in the 2026-11-30 review:

1. `RunRecord` has no schema version. Once partners hold history files, any field change
   needs a migration we cannot detect.
2. CI keeps no history between runs: `.playnium/` is not cached in our own workflow and the
   README only says "commit it or cache it". In CI the "reporter that remembers" remembers
   one run — so flake scoring, the headline feature, does nothing for most users.

## Scope

- `RunRecord.schema: 1`. `HistoryStore.read` treats a missing field as `0` (current shape),
  skips lines with a newer schema and reports how many it skipped.
- A documented GitHub Actions recipe (`actions/cache` restore + save of
  `.playnium/history.jsonl`, key per branch, restore-key `main`), used by our own `ci.yml`.
- Recipe notes for GitLab and CircleCI caches.

## Acceptance criteria

- [ ] Unit tests: v0 line read, v1 line read, v2 line skipped and counted
- [ ] `ci.yml` restores and saves history; a second CI run shows `N runs in history` > 1 in the job log
- [ ] README "History in CI" section with the three recipes
- [ ] `pnpm gate` green

## Out of scope

Size cap and tail reads (M4-S07); shard merge (M4-S01).
