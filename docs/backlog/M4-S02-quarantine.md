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

- [x] A quarantined test that fails does not increment `totals.failed`; it increments `totals.quarantined`
- [x] A quarantined test that passes 10 consecutive runs is listed under "ready to release" in the report
- [x] `quarantine add` refuses an id not present in history (typo guard) unless `--force`
- [x] Report section shows since-date, reason, owner, and last-10 trend
- [x] README: workflow (suggest → human adds → release); Limits: quarantine does not skip execution, only gating
- [ ] `pnpm gate` green

## Notes

- **Decisions (human, 2026-12-14):**
  1. Exit code: when every reason a run failed is a quarantined test, the reporter returns
     `{ status: 'passed' }` from `onEnd`. On by default; `quarantine: { gate: false }` keeps
     Playwright's exit code.
  2. CLI: a `playnium` bin in `@playnium/reporter`, run as `pnpm exec playnium quarantine …`.
  3. Key: the exact history id, `project::file::title › path`.
- **New public surface:**
  - option `quarantine: { file?, gate? }`;
  - `summary.json` gets `totals.quarantined` and a `quarantine` block;
  - optional `RunRecord.totals.quarantined`;
  - exported types `QuarantineEntry` and `QuarantineFile`;
  - the `playnium` bin.
- **Where each criterion is checked:**
  - Totals: the eval (nested run, flaky-demo `playnium.spec.ts` "quarantine (M4-S02)") and
    `test/quarantine.test.ts`.
  - Ready to release (exactly 10 runs, not 9, not after a failure or a retry-to-pass, every
    repetition) and the report section: `test/quarantine.test.ts`.
  - Typo guard: `test/cli.e2e.test.ts`, which spawns the CLI as a process.
- **The exit-status override** is kept narrow:
  - not after an `onError`;
  - not for an interrupted or timed-out run;
  - not when no test failed;
  - not with `failOnFlakyTests` and an unquarantined flaky test;
  - `unawaited: 'error'` still fails the run.

  A malformed file quarantines nothing: it fails closed.
- **No-op proofs:**
  1. `shouldPass` always false: "a run whose only failure is quarantined passes" fails, with
     exit code expected 0, received 1.
  2. Quarantined failures not split from `failed`: all three playnium cases fail on totals
     (`failed` 1 vs 0, `quarantined` 0 vs 1).
- **Naive:** a plain Playwright run whose known-flaky test fails exits 1.
- **The pass-rate chart** still counts quarantined failures: suite health is unchanged; only
  the gate excuses them.
- **PRD 04's open question** (config list or file) is answered by this story's scope (a file).
  PRD edits are left to the human: proposed in the PR description.
