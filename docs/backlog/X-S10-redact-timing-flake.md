---
id: X-S10
title: Redact timing guard — catch quadratic rules by growth, not by a wall-clock limit
module: X
epic: quality
status: in-progress
size: S
agent: reporter-dev
blocked-by: []
prd: docs/prd/04-reporting.md
---

## Why

`packages/reporter/test/redact.test.ts` has a guard against quadratic redaction rules: each
`redact()` call on four pathological 4,000-character lines (dotted, hyphenated, email-like,
`x://` runs) must take under 20 ms of wall-clock time. On 2026-12-14 it failed `pnpm gate`
once while the machine was busy (the first call took 102 ms), then passed 5 of 5 times on
its own. A wall-clock limit measures the machine as much as the code, so the merge bar is
flaky on a loaded developer machine or a shared CI runner — a P0 under `docs/testing.md`
("Flakiness in our own suite").

The guard exists for a real reason: before 77dd65b the email and credentials rules were
quadratic, 24–47 ms on such a line. Whatever replaces it must still catch that.

## Scope

- Replace the wall-clock limit with a measure that load does not move: how `redact()` time
  grows with line length on the same four shapes. Linear rules keep the time per character
  flat; a quadratic rule multiplies it by the size step.
- A test in the same file proves the new guard fails on a deliberately quadratic rule (the
  rules as they were before 77dd65b, added as custom patterns), so it is not a no-op.
- `packages/reporter/test/` only. No change to `src/redact.ts` or any exported API.

## Acceptance criteria

- [ ] The guard compares growth across input sizes, warms up first and takes the fastest of several interleaved samples, so load that slows every sample cancels out
- [ ] The guard fails against the pre-77dd65b email rule and against the pre-77dd65b credentials rule, asserted in the unit suite (runs in `pnpm gate`)
- [ ] Current rules pass the guard with 24 CPU-burning threads on a 12-core machine (measured, numbers in Notes)
- [ ] The reporter unit suite stays green 10 runs in a row under that load
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

Absolute speed budgets (`onTestEnd` ≤ 1 ms median, P-2) belong to the benchmark harness,
X-S03 (`pnpm bench`), which measures medians on purpose-built input outside the gate.

## Notes
