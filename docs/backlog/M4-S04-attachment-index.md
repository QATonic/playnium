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

- [ ] `playnium.spec.ts` strict-mode case shows its `playnium-strict-mode.md` body inline in the report (verify by grepping the HTML for "Verdict")
- [ ] Trace links are relative and work when the report folder is moved alongside `test-results`
- [ ] Attachments larger than 64 KB are linked, not inlined
- [ ] HTML size at 5,000 tests stays ≤ 2 MB (attachments are not embedded)
- [ ] `pnpm gate` green
