---
id: M4-S12
title: Quarantine — a failed shared hook is not the quarantined test's failure
module: 4
epic: governance
status: in-progress
size: M
agent: reporter-dev
blocked-by: [M4-S11]
prd: docs/prd/04-reporting.md
---

## Why

P0, ticket R02 of the external review of 0.1.0, reproduced. Playwright reports a failed
`afterAll` on the last test of its group. When that test is quarantined, the reporter excuses
the hook's failure with it and the run exits 0, although the test body passed and the suite's
shared cleanup did not happen. The README lists this as a limit and M4-S02's Notes record it;
the review shows it is the same false green as M4-S11.

## Scope

- Find failures that belong to a shared hook through the public `Reporter` interface: the
  steps (`TestStep.category`, `error`, `parent`), not an English error string alone.
- A failed shared hook blocks the override. When the origin cannot be told, block it too.
- Look at every error of an attempt (`result.errors`), so a body failure does not hide a hook
  failure in the same attempt.
- First step: record what each case below looks like to a reporter on Playwright 1.50 (the
  oldest supported version) and on the current one, in Notes.

## Decision needed (CI exit behavior: human)

- **A. Only shared hooks block (recommended):** `beforeAll`, `afterAll` and worker-fixture
  teardown. A failed `beforeEach` or `afterEach` is part of that one test, so its entry still
  covers it.
- **B. Every hook blocks.** Simpler and stricter, but a test quarantined for a flaky
  `beforeEach` fails the run again.

If Playwright's steps cannot tell the two apart on every supported version, B is the
fallback; stop and ask before building it.

## Acceptance criteria

- [ ] Eval (nested run): a quarantined test passes and its group's `afterAll` throws: exit 1. Red on 0.1.0: exit 0. The controls without an entry and with `gate: false` also exit 1
- [ ] Eval: a quarantined body failure plus a failing `afterAll` in the same attempt exits 1
- [ ] A failing `beforeAll` in a group whose only test is quarantined, and a failing worker-fixture teardown, each have an eval or, if Playwright already reports them outside the test, a note saying so
- [ ] A quarantined body failure with passing hooks still exits 0; `beforeEach` and `afterEach` failures follow the decision
- [ ] Retries and two tests with the same title in different groups are covered (unit tests)
- [ ] The eval cases pass on Playwright 1.50 and on the current version
- [ ] stderr names the hook as the reason; README's `afterAll` limit is removed or restated; CHANGELOG updated
- [ ] Hook tracking adds no measurable cost to `onStepBegin`/`onStepEnd` (bench number in the PR)
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Changing which test Playwright blames for a hook failure.
- The gate under `merge-reports` (documented limit).

## Notes

- `onStepBegin`/`onStepEnd` do nothing today when `unawaited: 'off'`. Hook tracking must work
  in that mode too.
