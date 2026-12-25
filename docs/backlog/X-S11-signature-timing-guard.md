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

- [ ] No absolute wall-clock limit left in `packages/*/test/*.test.ts` (a test asserting that elapsed time is under N ms); the signature test uses the shared growth check
- [ ] The guard fails on a deliberately quadratic reader, asserted in the unit suite
- [ ] The reporter unit suite stays green 10 runs in a row under 24 CPU-burning threads on a 12-core machine
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

Absolute speed budgets for `errorSignature` (M4-S03: 50 µs per call) belong to the benchmark
harness, X-S03.

## Notes
