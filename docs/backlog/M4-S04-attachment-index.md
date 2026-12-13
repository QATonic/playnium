---
id: M4-S04
title: Attachment index — link traces and Playnium attachments from the report
module: 4
epic: report
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

The strict-mode explainer and future diagnostics are attachments; the report does not
show them. Users open Playwright's HTML report to find them.

## Scope

Record `result.attachments` (name, contentType, path relative to `outputDir`) per attempt
in `TestRecord`. In the failed-tests table, render links for `trace.zip` (with the
`npx playwright show-trace` command) and inline-expand any `text/markdown` attachment
whose name starts with `playnium-`.

## Acceptance criteria

- [x] `playnium.spec.ts` strict-mode case shows its `playnium-strict-mode.md` body inline in the report (verify by grepping the HTML for "Verdict")
  (the case's nested run now adds the Playnium reporter; the eval asserts its `index.html` has
  `<summary>playnium-strict-mode.md</summary><pre>` and `## Verdict`; red on the old reporter, commit 18e6109)
- [x] Trace links are relative and work when the report folder is moved alongside `test-results`
  (`test/attachments.e2e.test.ts`: a real run with `trace: 'on'`, both folders copied elsewhere,
  every `href` is relative and resolves there)
- [x] Attachments larger than 64 KB are linked, not inlined (e2e: a 70 KB `playnium-big.md` is a link
  and none of its body is in the HTML; unit: `collectInline` skips it). An in-memory body over
  64 KB has no file to link: it is listed by name (README Limits).
- [x] HTML size at 5,000 tests stays ≤ 2 MB (attachments are not embedded) (unit test: 5,000 tests,
  500 failing with a trace, a screenshot and an 8 KB explanation each, under 2 MB; bench: 730 KB with
  500 inline 2 KB explanations)
- [x] `pnpm gate` green (107 + 125 unit tests, eval 59/59; `eval:stress` 177/177)

## Notes

- Paths are stored relative to the **report** folder (the Scope says `outputDir`; the report's
  is the one a link is relative to), `/`-separated. A file on another drive keeps no path.
- Every attachment with a file is linked, not only traces: screenshots, `error-context`, and
  Playwright's copies of path attachments (`attachments/<name>-<hash>`) are what users look for too.
- Only failing attempts' attachments are recorded, and only unexpected, non-infra failures keep
  them. They are stripped before the history line is written: nothing reads them back
  (security rule 8) and they would grow every line (P-8). The Scope's "in `TestRecord`" holds
  for the in-memory record the report is rendered from.
- Inline text goes through the reporter's redaction rules, on the whole text (security rule 7).
  The inline total is 512 KB of escaped HTML per report, so P-3 holds however many tests fail
  and whatever the text contains.
- The `show-trace` command is shown only for a path of letters, digits and `._/-`: it is meant
  to be pasted into a shell, and test code chooses attachment paths.
- New exported type `AttachmentRef` (the element type of `TestRecord.attachments`): a public
  API addition, flagged for the human in the PR.
- A trace's command path is relative to the config folder, where `npx playwright` runs.
- Pre-existing, not changed here: `redact.e2e.test.ts` leaves `packages/reporter/test-results/`
  behind (Playwright's default output dir is next to the nearest `package.json`); it is gitignored.
