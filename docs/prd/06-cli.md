# PRD 06 — Standard CLI wrapper (epic level)

**Status:** draft · **Order:** 5th · **Package:** `@playnium/cli` (binary `pw`)

## Problem (verified)

`--reporter` on the command line replaces the config's reporter array. Codegen records
literal interactions with zero abstraction. Chrome 136+ blocks automation on the default
user-data directory, breaking authenticated codegen. Sharded runs need blob + a separate
`merge-reports` step. The full command set is Node-only.

## Epics

| epic | outcome |
|---|---|
| E6.1 `pw test` | merges CLI reporters with config reporters; passes everything else through untouched |
| E6.2 `pw codegen --refactor` | post-processor: role-based locators, dedupe navigation, map steps onto existing page objects |
| E6.3 Managed codegen profile | isolated user-data-dir created on demand; cookie import from the real browser via a small extension |
| E6.4 `pw ci` | shard → collect → merge → publish in one command, provider-aware |
| E6.5 `pw doctor` | version alignment for `@playwright/test`, `@playwright/mcp`, browsers, Node; prints the fix |

## Non-goals

Reimplementing any Playwright command. `pw` shells out to `playwright`.

## Gate to start

Module 4 shipped; `pw doctor` is pulled forward if Module 8 needs it first.
