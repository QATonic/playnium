---
id: M4-S08
title: Flake score — count same-code flips only; exclude infrastructure failures
module: 4
epic: flake-scoring
status: in-progress
size: M
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

`flakeScores` counts any outcome change between consecutive runs as a flaky event. A real
regression (pass → fail after a commit), its fix, an edit loop on a laptop, or one run where
the browser could not start all look like flakes. Review evidence: after a single run that
failed because the Chromium build was missing, the next green run reported **"22 flaky in
history"**. A flake score that cries wolf is worse than none: it trains people to ignore it.

## Scope

- Record `git.dirty` (uncommitted changes) in `RunRecord` (env override for CI not needed:
  CI checkouts are clean).
- A flip counts only between two runs with the **same `git.sha`, both clean**. Retry-to-pass
  (`outcome: 'flaky'`) always counts.
- Classify infrastructure failures (browser launch/executable errors, `webServer` start
  failure, worker process crash) by signature; store `category: 'infra'` on the
  `TestRecord`; exclude them from flips and clusters, and show them in their own HTML
  section.
- Runs whose tests are all `infra` do not count toward `runsSeen`.

## Decision needed (public API — human)

`TestRecord` gains optional `category?: 'infra'` and `RunRecord.git` gains `dirty?: boolean`.
Both additive.

## Acceptance criteria

- [x] Pair tests: same-sha flip counts / different-sha flip does not / dirty run does not / retry-to-pass counts regardless of sha
  — `packages/reporter/test/analyze.test.ts` (also: unknown sha or missing `dirty` is not clean). Red before the change: 8 of 10 failed.
- [x] Pair tests for infra classification: launch error, missing executable, webServer timeout → infra; an app `TimeoutError` → not infra
  — `test/infra.test.ts`, one pair per rule (plus worker crash); `test/infra.e2e.test.ts` checks a real `browserType.launch` failure under the Playwright runner.
- [x] Scenario test: history = [all-infra run, green run] → 0 flaky
  — `analyze.test.ts` "scenario: [all-infra run, green run]" with 22 tests on the same clean commit, so only the infra rule keeps it at 0.
- [x] HTML report has an "Infrastructure failures" section; `summary.json` gains `infra` count
  — asserted end to end in `test/infra.e2e.test.ts` (the launch failure is in that section, not in "Failed tests", and is not clustered).
- [x] README Limits rewritten to match the new formula; PRD 04 open question answered in the PR description (PRD edit is a human PR)
  — reporter README "What it computes" and Limits; the PRD answer is in the PR body ("PRD 04 open question").
- [x] `pnpm gate` green
  — 107 + 67 unit tests; `[eval] PASS — 59 expected outcomes, 0 unexpected, 0 flaky`. The demo's own history went from "1 flaky in history" to 0.

## Notes

- **Decision (human, 2026-12-08):** add both optional fields, `TestRecord.category?: 'infra'`
  and `RunRecord.git.dirty?: boolean`. Nothing else exported changed; `isInfraFailure` and
  `infraFailures` are internal.
- **Unknown means not clean.** A run without a sha, or without `dirty` (no git, or history
  written before this change), never makes a flip count. Only retries-to-pass do.
- **`dirty` looks at tracked files only** (`git status --porcelain --untracked-files=no`):
  untracked output a project forgot to ignore would otherwise mark every run dirty.
- **Infra records are skipped entirely** in scoring: not a flip, not a run seen, not in the
  trend. That covers "runs whose tests are all infra do not count toward runsSeen", and also
  an infra test inside an otherwise normal run.
- **Only an unexpected final outcome is infra.** A launch failure followed by a pass on retry
  stays a retry-to-pass (flaky), as the story says retries always count.
- **`webServer` failures** are run-level errors: Playwright runs no test, so no test record
  exists to classify. The rule is there for completeness and documented as such.
- **Cold-review fixes:** a retry-to-pass now compares as a pass, so ✓~✓ is one event, not
  three; a skipped run no longer breaks the flip chain (✓·✗ counts); `git` runs in the
  config's directory, without a shell, with `--no-optional-locks`; remote-browser
  `browserType.connect`/`connectOverCDP` failures are infra; a test is infra only when every
  failing attempt was (an app failure on attempt 1 keeps its signature); the report says when
  flips were not counted for the run.
