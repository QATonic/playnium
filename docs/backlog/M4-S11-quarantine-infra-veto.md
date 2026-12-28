---
id: M4-S11
title: Quarantine — an infrastructure failure is never excused
module: 4
epic: governance
status: review
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

P0, ticket R01 of the external review of 0.1.0 (2026-12-28), reproduced with the published
packages on Windows. When the browser cannot launch and the failing test is quarantined, the
run exits 0: CI is green although no browser ever started. The same run exits 1 without the
quarantine entry, and with `quarantine: { gate: false }`. The report does say "1
infrastructure failure", but `shouldPass` (`src/quarantine.ts`) only asks whether every
failing test is listed. It never reads `category: 'infra'`. An entry says "this test is
flaky"; it says nothing about the machine.

## Scope

- `shouldPass` refuses the override when a failing quarantined test failed for infrastructure
  reasons, by the policy decided below.
- The refusal is said on stderr, with its reason, whatever `stdout` is.
- Counting does not change: the test stays in `totals.quarantined` and in `infra`, and its
  entry stays in the file.

## Decision needed (CI exit behavior: human)

1. **Which infrastructure failures block the override?**
   - **A. All of them (recommended):** launch, remote connect, missing executable, worker
     crash. One rule, the same as `infra.ts`. It reverses a documented behavior: the README
     says a worker crash inside a quarantined test is excused, so a test known to crash its
     own worker could no longer be quarantined.
   - **B. Launch and connect only.** Worker crashes stay excused as documented.
2. **A test with mixed attempts** (one infrastructure failure, one ordinary failure):
   - **A. Any infrastructure attempt blocks (recommended):** fails closed. Needs a per-attempt
     flag, because `category` is removed once an attempt fails in the app.
   - **B. Only when every failing attempt was infrastructure,** today's meaning of `infra`.

## Acceptance criteria

- [x] Eval (nested run, `executablePath` that does not exist, the failing test quarantined): exit 1. Red on 0.1.0: exit 0. The controls without an entry and with `gate: false` also exit 1
- [x] Eval: an ordinary quarantined failure still exits 0 with the gate on and 1 with it off
- [x] An infrastructure failure next to an ordinary quarantined failure exits 1
- [x] Launch, connect and worker-crash failures, and mixed attempts, each have a `shouldPass` unit test that states the decided result — `test/veto.test.ts`: `attemptVeto` per kind, mixed attempts through the whole reporter; `shouldPass` itself in `test/quarantine.test.ts`
- [x] With `failOnFlakyTests`, a retry-to-pass whose first attempt was an infrastructure failure follows the decided policy (unit test)
- [x] stderr names the reason the run was not excused; `totals.quarantined`, `infra` and `quarantine.json` are unchanged
- [x] README: the gate's list of exceptions and the worker-crash sentence match the decision; CHANGELOG says CI exit behavior changed
- [x] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Hook failures (M4-S12). Showing the decision in the reports (M4-S13).
- New infrastructure message rules.

## Notes

- Workaround for 0.1.0 users until this ships: `quarantine: { gate: false }`.
- **Decisions (human, 2026-12-28):** 1A, every infrastructure failure blocks the override, worker
  crashes included; 2A, one infrastructure attempt is enough.
- **As built:** `src/veto.ts` looks at every error of every failing attempt of a quarantined
  test. The result stays in the reporter, not on the record, so history lines do not change.
  stderr explains a refusal only when the vetoes are the one thing keeping the run red.
- **Red first:** the eval got exit 0 where 1 is expected; after the fix, exit 1.
- **Gate (2026-12-28):** 174 + 218 + 6 unit tests, lint 0 errors, internals and backlog OK, eval 101
  expected and 0 unexpected, frameworks 16 passed. `eval:stress`: 303 expected, 0 unexpected;
  frameworks 48 passed. An earlier stress run, on a machine busy with other work, failed once in
  303 on the M1-S13 plain-page case (1,536 ms against its 1,250 ms wall-clock limit), which this
  change does not touch.
