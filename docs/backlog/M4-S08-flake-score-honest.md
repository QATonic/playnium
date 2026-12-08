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

- [ ] Pair tests: same-sha flip counts / different-sha flip does not / dirty run does not / retry-to-pass counts regardless of sha
- [ ] Pair tests for infra classification: launch error, missing executable, webServer timeout → infra; an app `TimeoutError` → not infra
- [ ] Scenario test: history = [all-infra run, green run] → 0 flaky
- [ ] HTML report has an "Infrastructure failures" section; `summary.json` gains `infra` count
- [ ] README Limits rewritten to match the new formula; PRD 04 open question answered in the PR description (PRD edit is a human PR)
- [ ] `pnpm gate` green
