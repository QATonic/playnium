---
id: M4-S02
title: Quarantine — exclude known-flaky tests from the pass/fail gate
module: 4
epic: governance
status: in-progress
size: M
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Slack's approach to flake was auto-detect and suppress; teams need the suppress half to
be explicit and reviewable, not a `.skip` nobody remembers.

## Scope

`.playnium/quarantine.json`: `{ "<test id>": { "since": ISO, "reason": string, "owner"?: string } }`.
Reporter marks quarantined tests in the report (separate section), excludes them from
`totals.failed` into `totals.quarantined`, and `summary.json` carries both. A CLI
`npx playnium quarantine add|remove|list` edits the file. The reporter *suggests*
quarantine for tests with score ≥ 0.3 over ≥ 5 runs; it never auto-adds.

## Acceptance criteria

- [ ] A quarantined test that fails does not increment `totals.failed`; it increments `totals.quarantined`
- [ ] A quarantined test that passes 10 consecutive runs is listed under "ready to release" in the report
- [ ] `quarantine add` refuses an id not present in history (typo guard) unless `--force`
- [ ] Report section shows since-date, reason, owner, and last-10 trend
- [ ] README: workflow (suggest → human adds → release); Limits: quarantine does not skip execution, only gating
- [ ] `pnpm gate` green
