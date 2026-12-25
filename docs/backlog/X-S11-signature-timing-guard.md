---
id: X-S11
title: Signature timing guard — replace the 200 ms wall-clock limit with a growth check
module: X
epic: quality
status: review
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
- [x] `pnpm gate` green; `pnpm eval:stress` green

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
- **The signature guard:** the four long-space messages of the old test, plus a long first line.
  - `errorTarget` cuts each line to 4,000 characters before its regexes run, so the target
    shapes scale to 0.45 n: the long line is 3,600 characters, under the cut. The first line
    is not cut inside `errorSignature`, so it scales to n.
  - Measured (Node 26, 12 cores, idle): 0.22–0.32 on the `Locator:` and Call log shapes,
    0.41–0.73 on the other three.
- **No-op proofs:** each one models a regression where it would sit. They run before
  `errorSignature`, on the same lines:
  - the two target regexes from before 3dbc26d (a lazy capture, then `\s*$`), on each line
    after the same 4,000-character cut;
  - a trailing-space trim by regex (`/\s+$/`) on the first line, as a new `LINE_RULES` entry
    could be.
  - The guard must throw on each. Measured 6.1–7.9: about 2× above the limit, and the real
    reader is about 4× below it. The proofs take 1–4 s each.
- **Cold review (MERGE WITH NITS, no BLOCK):**
  - FLAG fixed: the first version's 8,000-character target lines went past the cut. A
    quadratic pattern inside `errorTarget` then read 0.00, and only the uncut proofs failed.
    No shape stretched the first line either. Fixed as above.
  - FLAG fixed: the docs' wording. `performance.md` and the test's comment now say what the
    guard holds.
  - FLAG accepted: the proofs carry the flake risk (one median under 3 passes the guard). The
    margin widened from 1.8× to 2×.
  - NITs: the move from `redact.test.ts` is faithful; `growth.ts` is typechecked and linted,
    and `test/*.test.ts` does not pick it up; criterion 1 confirmed.
- **Criterion 1:** `grep` over `packages/*/test/*.test.ts` finds no elapsed-time limit left.
  `merge.e2e` and `cli.e2e` check that recorded timestamps fall inside the window the test
  observed. Load can only widen that window, so neither is a wall-clock limit.
- **Criterion 3:** 24 CPU-burning worker threads on 12 cores, on the version before the review
  fix: the reporter suite ran 201 tests, 0 failures, 10 runs out of 10, at 97–116 s per run
  (about 30 s idle). Rerun after the fix, same load: 202 tests, 0 failures, 10 out of 10, at
  103–130 s per run.
  - My first two attempts were broken and never ran the suite: a backgrounded `&&` chain
    lost the scratch path. The final run requires at least 200 tests per run to count it.
- **Not checked:** Node 22 and Node 20. CI could not run this month: GitHub refused the jobs
  for account billing.
