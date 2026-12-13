---
id: M4-S05
title: GitHub Actions job summary
module: 4
epic: ci
status: review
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

- [x] Unit test renders the markdown from a fixture `RunRecord[]` and matches a snapshot
  (`test/githubSummary.test.ts`: 3 runs, 3 clusters, 5 flaky tests, frozen in
  `test/fixtures/github-summary.snapshot.md`, shown in the PR for review; `UPDATE_SNAPSHOT=1` rewrites it.
  `repeat.e2e.test.ts` checks a real run appends it when `GITHUB_STEP_SUMMARY` is set)
- [x] Writing the summary never throws into the run (wrapped; one `console.warn`) (unit test: appending
  to a directory gives exactly one warning and no throw; rendering runs inside the same `try`)
- [x] ≤ 2 KB for a run with 3 clusters and 5 flaky tests (the fixture: 1,008 bytes; a 5,000-character
  error is clipped and stays under 2 KB too)
- [x] README: screenshot of the summary in a PR
  (human decision 2026-12-13: the repository is private, so the README shows the summary's
  markdown verbatim, written by the reporter for the eval suite, instead of a screenshot)
- [x] `pnpm gate` green (107 + 133 unit tests, eval 59/59; `eval:stress` 177/177)

## Notes

- No new option: the block is written whenever `GITHUB_STEP_SUMMARY` is set, as the Scope
  says, so there is no public API change.
- Nested Playwright runs (the reporter's e2e tests, the eval's `nestedRun`, `eval:stress`)
  delete `GITHUB_STEP_SUMMARY`, so the CI run page gets one block, from the gate's eval.
- CI sets `PLAYNIUM_REPORT_URL` to the run page, which lists the `playnium-report` artifact:
  an artifact has no stable URL before it is uploaded, after the tests.
- Text is escaped for markdown and tables (titles: backslash escapes; errors and locators:
  code spans with a fence longer than any backtick run inside) and clipped.
- The README screenshot needs a real CI run with this code: it is taken from the batch PR's
  run and added before the PR is approved.
- Cold review (fixed): the block now stays within 2 KB by dropping rows (flaky first; the
  heading says how many), since long titles at the clip limits reached 2.4 KB; the trend keeps
  its newest runs; titles cannot autolink or @mention (U+2060); a missing snapshot fails;
  "No failure clusters." when only infra failures; "N+ runs" with a full window; the branch
  is a code span on its own line.
- `docs/security.md` rule 4 gains an exception for `$GITHUB_STEP_SUMMARY`, flagged in the PR
  for human approval (the Scope requires the write; the rule did not allow it).
