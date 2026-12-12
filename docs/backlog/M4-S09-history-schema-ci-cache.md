---
id: M4-S09
title: History schema version and CI persistence that works out of the box
module: 4
epic: history
status: done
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

- [x] Unit tests: v0 line read, v1 line read, v2 line skipped and counted
  (`test/store.test.ts`, 9 tests; red on the old `store.ts` first, commit 79c2576)
- [x] `ci.yml` restores and saves history; a second CI run shows `N runs in history` > 1 in the job log
  (PR #32 run 49006668719: `Cache restored from key: playnium-history-main-49006089908-1`, then
  `[playnium] 2 runs in history`)
- [x] README "History in CI" section with the three recipes (GitHub Actions run here; GitLab
  and CircleCI follow their docs, not run)
- [x] `pnpm gate` green (107 + 76 unit tests, eval 59/59; `eval:stress` 177/177)

## Out of scope

Size cap and tail reads (M4-S07); shard merge (M4-S01).

## Notes

- PR #31 was merged at the first implementation commit, before the cold review's fixes; the
  fixes and this status change land in a follow-up PR from the same branch.
- CI evidence so far: PR #31's run (49005614623) and `main`'s first run (49006089908) each
  printed `[playnium] 1 run in history` (nothing to restore yet) and saved
  `playnium-history-…-<run_id>-1`. PR #32's run (49006668719) restored `main`'s entry and
  printed `[playnium] 2 runs in history`.
- `HistoryStore.skippedNewer` (a field set by `read()`) is the shape for "reports how many it
  skipped"; `read()` keeps its return type. **Decided by the human on 2026-12-12 (PR #32):
  keep the field** rather than returning `{ runs, skippedNewer }` from `read()`.
- `read(0)` still reads every run; skipped lines no longer use up `limit`.
