---
id: M4-S12
title: Quarantine — a failed shared hook is not the quarantined test's failure
module: 4
epic: governance
status: review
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

- [x] Eval (nested run): a quarantined test passes and its group's `afterAll` throws: exit 1. Red on 0.1.0: exit 0. The controls without an entry and with `gate: false` also exit 1
- [x] Eval: a quarantined body failure plus a failing `afterAll` in the same attempt exits 1
- [x] A failing `beforeAll` in a group whose only test is quarantined, and a failing worker-fixture teardown, each have an eval or, if Playwright already reports them outside the test, a note saying so
- [x] A quarantined body failure with passing hooks still exits 0; `beforeEach` and `afterEach` failures follow the decision
- [x] Retries and two tests with the same title in different groups are covered (unit tests)
- [x] The eval cases pass on Playwright 1.50 and on the current version — the eval on 1.63.0; the same shapes as 13 nested runs each on 1.50.0 and 1.66.1 (Notes)
- [x] stderr names the hook as the reason; README's `afterAll` limit is removed or restated; CHANGELOG updated
- [x] Hook tracking adds no measurable cost to `onStepBegin`/`onStepEnd` (bench number in the PR) — nothing was added there; `onTestEnd` (P-2) median 0.018 ms on a busy machine, budget 1 ms
- [x] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Changing which test Playwright blames for a hook failure.
- The gate under `merge-reports` (documented limit).

## Notes

- `onStepBegin`/`onStepEnd` do nothing today when `unawaited: 'off'`. Hook tracking must work
  in that mode too.
- **Decision (human, 2026-12-28):** A, only shared hooks block.
- **What a reporter sees** (probed on Playwright 1.50.0, 1.63.0 and 1.66.1: the same tree, only
  fixture and expect titles are worded differently). Every attempt has three top-level steps of
  category `hook`, and a failure sets `error` on the root and, unless it is boxed, on the failing
  child:

  | failure | root | child |
  |---|---|---|
  | `beforeAll` / `beforeEach` | Before Hooks | `hook`, "beforeAll hook" / "beforeEach hook" |
  | `afterAll` / `afterEach` | After Hooks | `hook`, "afterAll hook" / "afterEach hook" |
  | any hook with a title of its own | the same roots | `hook`, that title: its kind is lost |
  | `test.skip(callback)` on a group | Before Hooks | `hook`, "skip modifier" |
  | test fixture setup / teardown | Before Hooks / After Hooks | `fixture` |
  | boxed test fixture (`{ box: true }`) | Before Hooks / After Hooks | none |
  | worker fixture setup | Before Hooks | `fixture`, same as a test fixture |
  | worker fixture teardown, after a failed test | Worker Cleanup | `fixture` |
  | worker fixture teardown, after a passed test | none: `onError`, already blocking | |

  Hook timeouts look the same as hook errors.
- **Consequences:** a hook with a custom title blocks (its origin cannot be told); a failed worker
  fixture setup is still excused, and is safe because every test that uses it fails by itself.
  Both are in the README's Limits.
- **Cold review (DO NOT MERGE), all addressed:**
  - BLOCK: the decisions and this table were not committed yet. Committed.
  - Boxed fixtures: the run stays red, as the scope asks for an unknown origin, but stderr blamed
    a shared hook. It now says what is known; unit-tested and in the README.
  - Two false greens a reporter cannot tell from the test's own failure, now in the README: an
    unhandled rejection during a worker fixture's teardown (no step, exactly like a `throw` in
    the body, so "when the origin cannot be told, block it too" does not hold for it) and a
    launch error rethrown with another message.
- **No step tracking needed:** `result.steps` is complete at `onTestEnd`, so nothing was added
  to `onStepBegin`/`onStepEnd` and it works with `unawaited: 'off'`. Only failing attempts of
  quarantined tests are read.
- **Version check:** 13 cases (launch, connect, crash, ordinary, each hook and fixture kind)
  against the built reporter on Playwright 1.50.0 and 1.66.1: all 26 exit codes as intended.
  The eval itself runs on 1.63.0.
- **Red first:** the four shared-hook evals got exit 0 where 1 is expected. The
  `beforeEach`/`afterEach` eval was green before and after: it guards against over-blocking.
- **Gate (2026-12-28):** 174 + 218 + 6 unit tests, lint 0 errors, internals and backlog OK, eval 101
  expected and 0 unexpected, frameworks 16 passed. `eval:stress`: 303 expected, 0 unexpected;
  frameworks 48 passed. An earlier stress run, on a machine busy with other work, failed once in
  303 on the M1-S13 plain-page case (1,536 ms against its 1,250 ms wall-clock limit), which this
  change does not touch.
