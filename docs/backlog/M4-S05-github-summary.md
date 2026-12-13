---
id: M4-S05
title: GitHub Actions job summary
module: 4
epic: ci
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

The first place a developer looks at a red PR is the Actions tab. A summary there removes
the "download the artifact" step for the common case.

## Scope

When `GITHUB_STEP_SUMMARY` is set, append a markdown block: tiles line, top 5 clusters,
top 5 flaky, link text for the uploaded report artifact if `PLAYNIUM_REPORT_URL` is set.

## Acceptance criteria

- [ ] Unit test renders the markdown from a fixture `RunRecord[]` and matches a snapshot
- [ ] Writing the summary never throws into the run (wrapped; one `console.warn`)
- [ ] ≤ 2 KB for a run with 3 clusters and 5 flaky tests
- [ ] README: screenshot of the summary in a PR
- [ ] `pnpm gate` green
