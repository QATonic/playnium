# PRD 04 — Reporting & governance (`@playnium/reporter`)

**Status:** approved · **Owner:** CTO · **Agent:** `reporter-dev` · **Last reviewed:** 2026-10-30

## Problem

Playwright's HTML reporter shows one run and forgets it. It cannot say that a test failed 4
of the last 20 runs in three different ways, or that 40 failures tonight are one strict-mode
violation. Slack measured 553 hours per quarter triaging failures the default reporter could
not categorize. Sharded CI makes it worse: one report per shard, merged by hand.

## Users

QA leads (daily triage), platform engineers (CI health), engineering managers (trend over
sprints). Later: AI-tooling owners who need to see what agents generated and healed.

## Scope

| capability | status | story |
|---|---|---|
| Append-only JSONL history | shipped | — |
| Flake score (retry-to-pass or outcome flip over window) | merged; fix planned (same-commit flips only, infra failures excluded) | M4-S08 |
| Failure clustering by normalized signature | merged; fix planned (locator-aware signature) | M4-S03 |
| History schema version; CI persistence recipe used by our own CI | planned | M4-S09 |
| Single-file HTML report, phone-readable | shipped | — |
| `summary.json` for CI | shipped | — |
| Cross-shard history merge (`playwright merge-reports --reporter=@playnium/reporter` first; `playnium merge` only for what it cannot do) | planned | M4-S01 |
| Quarantine list: known-flaky tests excluded from pass/fail gate | planned | M4-S02 |
| Error-signature rules from partners, with tests | planned | M4-S03 |
| Attachment index: link strict-mode explainer and traces from the report | planned | M4-S04 |
| GitHub Actions job summary (`$GITHUB_STEP_SUMMARY`) | planned | M4-S05 |
| Redaction option for error headlines | merged | M4-S06 |
| History pruning and size cap | planned | M4-S07 |
| Opt-in anonymous telemetry ping | later | needs privacy review |
| Hosted dashboard, team views, defect linking | later | paid layer, separate PRD |
| Generated-test redundancy detector, CI budget | later | after Module 9 |

## Non-goals

- Replacing Playwright's HTML reporter. We sit beside it.
- A database. History is a file; the hosted layer is where a database lives.
- Auto-creating Jira/GitHub issues. Humans file defects.

## Acceptance criteria (module level)

- [ ] `onTestEnd` is O(1); all analysis happens in `onEnd`. Measured: ≤ 1 ms per test at 5,000 tests.
- [ ] Report renders at 5,000 tests in ≤ 2 s and the HTML is ≤ 2 MB.
- [ ] History is never rewritten; a corrupt tail line is skipped, not fatal.
- [ ] Every signature-normalization rule has a unit test proving two variants cluster and two distinct errors do not.
- [ ] Node built-ins only.
- [ ] Reporter failure never fails the test run (wrapped; logs once).

## Success metric

Partner reports "time from red CI to knowing what to fix" drops below 5 minutes for runs
with ≤ 3 clusters.

## Open questions

- Flake-score formula: should outcome flips weigh less than retries-to-pass? (Collect partner data first.)
  The 2026-11-30 review settled a prior question: a flip only counts between two clean runs
  of the same commit, and infrastructure failures never count (M4-S08). Weighting stays open.
- Should quarantine be a config list or a file the reporter writes and a human edits? (Leaning file: `.playnium/quarantine.json`.)
