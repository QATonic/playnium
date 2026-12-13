---
id: M4-S02
title: Quarantine — exclude known-flaky tests from the pass/fail gate
module: 4
epic: governance
status: review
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
- [x] `pnpm gate` green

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
- **Cold review (DO NOT MERGE), all three BLOCKs fixed:**
  1. **Tests that never ran.** The override passed runs where a quarantined failure had
     stopped other tests (a serial group, a failed `beforeAll`, a setup project). It now
     refuses whenever any test did not run, using Playwright's own `didNotRun` rule. The new
     eval (a quarantined failure in a `describe.serial`) went red first (exit 0, expected 1).
     This also covers `maxFailures`.
  2. **Shell injection in the add command** shown in the report and `list`. It is now shown
     only for an id with no shell-expanded characters (`shellArg`, unit-tested with
     `$(…)`, backticks, `%`, `!`, quotes and control characters).
  3. **CLI writes outside `.playnium/`.** It now refuses any write outside a `.playnium`
     folder (security rule 4).
- **FLAGs fixed:**
  - `--force` still validates the id;
  - the override is announced on stderr whatever `stdout` is;
  - ready to release counts only runs since `since`;
  - `quarantineReport` is one pass over the records (7.6 ms at 20 × 5,000 tests with 100 entries;
    in `docs/performance.md`);
  - the eval floor is 93.
- **FLAGs documented:** list the reporter first; sharded runs; un-ignoring the file in git;
  the typo guard reads local history (`--history`); `maxFailures`.
- **NITs:**
  - fixed: a quarantined failure stays in the failed list, tagged, with its trace; an infra
    failure counts in `quarantine.failed`; the CLI strips control characters; new
    `--window`; a test runs the built `dist/cli.js`; README wording on worker crashes and
    infra totals;
  - documented: no lock in the CLI.
- **Second cold review** (of the fix commit): BLOCKs 1 and 3 are confirmed fixed. BLOCK 2 was
  still open: PowerShell reads the curly quotes U+201C–U+201E as double quotes, and the
  reviewer ran an injected command through one.
  - `shellArg` is now an allowlist: letters, marks and digits of any script; currency signs
    but `$`; spaces and `._:/@,+=#()[]{}<>|&;*?~^'›-`.
  - It is unit-tested with curly quotes, C1 controls, and German and Japanese titles.
  - `isTestId` now also refuses C1 controls.
- **Also from the second review:**
  - fixed: the README code fence; the temp file is created with `wx` (never through
    something already at that path); the `.playnium` folder check runs only for
    `add`/`remove`, after usage checks; the stale "merging planned" line;
  - added: an eval for a `beforeAll` failure in a quarantined test (floor 94). With the
    did-not-run check disabled, both did-not-run evals fail;
  - documented: `afterAll` failures land on the group's last test;
  - for the PR: `--window` is new CLI surface.
- **PRD 04's open question** (config list or file) is answered by this story's scope (a file).
  PRD edits are left to the human: proposed in the PR description.
