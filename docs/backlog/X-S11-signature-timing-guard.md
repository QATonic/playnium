---
id: X-S11
title: Signature timing guard — replace the 200 ms wall-clock limit with a growth check
module: X
epic: quality
status: in-progress
size: S
agent: reporter-dev
blocked-by: [X-S10]
prd: docs/prd/04-reporting.md
---

## Why

Found in the X-S10 cold review. `packages/reporter/test/signature.test.ts` ("reading the
target is linear: a line of 100,000 spaces costs milliseconds, not seconds") asserts each
`errorSignature()` call takes under 200 ms of wall-clock time. That is the same kind of guard
that failed `pnpm gate` on a busy machine in X-S10 (a 20 ms limit, 102 ms measured): the
limit measures the machine as much as the code. The margin is wider (200 ms), so it has not
been seen to fail yet, but nothing about it is load-proof.

## Scope

- Replace the limit with the growth check X-S10 built for `redact.test.ts` (median of
  back-to-back pair ratios across two line lengths, fail only if every measurement exceeds
  the limit). Move that helper to a shared file under `packages/reporter/test/` so both
  tests use one implementation.
- A no-op proof: the guard fails on a deliberately quadratic stand-in for the target reader.
- `packages/reporter/test/` only; no change to `src/`.

## Acceptance criteria

- [x] No absolute wall-clock limit left in `packages/*/test/*.test.ts` (a test asserting that elapsed time is under N ms); the signature test uses the shared growth check
- [x] The guard fails on a deliberately quadratic reader, asserted in the unit suite
- [x] The reporter unit suite stays green 10 runs in a row under 24 CPU-burning threads on a 12-core machine
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

Absolute speed budgets for `errorSignature` (M4-S03: 50 µs per call) belong to the benchmark
harness, X-S03.

## Notes

- **Shared check:** the growth check from X-S10 moved from `redact.test.ts` to
  `packages/reporter/test/growth.ts` (`growth`, `assertLinear`), with the same constants:
  - 1,000 characters against 8,000;
  - median of 7 back-to-back pairs;
  - limit 3×, failing only if 3 measurements in a row exceed it.
  The notes specific to redact (its short-line floor, its blind spots) stay in `redact.test.ts`.
- **The signature guard:** the four long-space messages of the old test, at n characters.
  - Measured (Node 26, 12 cores, idle): 0.23–0.29 on the `Locator:` and Call log shapes,
    0.43–0.70 on the other two.
  - Below 1 because `errorTarget` cuts lines to 4,000 characters, so the 8,000-character
    line costs less than its length.
- **No-op proof:** the two target regexes from before 3dbc26d (a lazy capture, then `\s*$`)
  read the same lines, without the cut, before `errorSignature`.
  - The guard must throw on each. Measured 5.5–7.4, so the margin is about 2× above the
    limit and 4× below it for the real reader.
  - The proofs take 3–6 s each, which makes the reporter suite about 9 s longer.
- **Criterion 1:** `grep` over `packages/*/test/*.test.ts` finds no elapsed-time limit left.
  `merge.e2e` and `cli.e2e` check that recorded timestamps fall inside the window the test
  observed. Load can only widen that window, so neither is a wall-clock limit.
- **Criterion 3:** 24 CPU-burning worker threads on 12 cores. The reporter suite ran 201
  tests, 0 failures, 10 runs out of 10, at 97–116 s per run (about 30 s idle).
  - My first two attempts were broken and never ran the suite: a backgrounded `&&` chain
    lost the scratch path. The final run requires at least 200 tests per run to count it.
- **Not checked:** Node 22 and Node 20. CI could not run this month: GitHub refused the jobs
  for account billing.
