---
id: M4-S06
title: Redaction — scrub secrets and PII from error headlines and summaries
module: 4
epic: security
status: done
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

Partners send us `summary.json`. Error headlines can include emails, tokens, or URLs with
query strings (security.md, D-3). This must exist before the first partner ships data.

## Scope

Reporter option `redact: { patterns?: RegExp[], builtins?: boolean }` (default builtins on):
emails, bearer/basic tokens, `?token=`/`?key=` query params, AWS-style keys, JWTs.
Applied to `errorHead` before it is stored; `errorSignature` already strips most, but
apply there too. Replacement is `[redacted:<kind>]`.

## Acceptance criteria

- [x] Unit tests for each builtin with a positive and a near-miss negative
- [x] History and summary never contain a matched pattern (test writes a fake JWT into an error and greps the outputs)
- [x] Custom patterns are applied after builtins
- [x] README: what is redacted by default, how to add patterns, and that redaction is best-effort
- [x] `pnpm gate` green (CI run 45006088597 on main, 2026-11-22; marked in review 2026-11-30)
