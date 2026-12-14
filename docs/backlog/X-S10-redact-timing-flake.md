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

- [x] The guard compares growth across input sizes, warms up first, and pairs back-to-back samples so load or a core switch that slows both halves of a pair cancels out; the median pair drops the rest — `growth` and `assertLinear` in `redact.test.ts`
- [x] The guard fails against the pre-77dd65b email rule and against the pre-77dd65b credentials rule, asserted in the unit suite (runs in `pnpm gate`), and those proofs are not flaky themselves — with the limit set to `Infinity` in a throwaway copy both go red; 60/60 runs green, 4 at a time (the first estimator failed 3/40 in review)
- [x] Current rules pass the guard with 24 CPU-burning threads on a 12-core machine (measured, numbers in Notes)
- [x] The reporter unit suite stays green 10 runs in a row under that load — 10/10, 199 tests each
- [x] `pnpm gate` green; `pnpm eval:stress` green — on bd51cbd: 174 + 199 + 6 unit tests, internals OK, backlog OK (38 stories), `[eval] PASS — 94 expected outcomes, 0 unexpected, 0 flaky`, `[eval:frameworks] PASS — 16`; stress: `[eval] PASS (--repeat-each=3) — 282 expected outcomes, 0 unexpected, 0 flaky`, `[eval:frameworks] PASS (--repeat-each=3) — 48`

## Out of scope

- Absolute cost. After this story nothing in the gate bounds what `redact()` costs on a
  4,000-character line; that is a benchmark's job. X-S03 (`pnpm bench`) does not list
  worst-case `redact` lines as an input today; the gap is recorded in X-S03's Notes as a
  proposal, the budget is a human decision.
- The same kind of wall-clock limit in `signature.test.ts` (found in review): X-S11.

## Notes

- **Approach picked from the three in the brief.** Warm-up alone keeps an absolute limit,
  which load still moves. Counting regex work is not possible from JS, and
  `process.cpuUsage()` ticks at ~15.6 ms on Windows (`threadCpuUsage` needs Node 23.9; the
  repo supports 20). So: growth across sizes, with warm-up, paired samples and a median.
- **The measure.** One pair times the 1,000-character line 8 times, then the 8,000-character
  line once: the same number of characters, so the ratio is ~1 for linear rules and ~8 for a
  quadratic one (5–6.5 in practice: the linear builtins dilute it). Median of 7 pairs; a
  shape fails only if 3 measurements in a row are ≥ 3.
- **Why pairs and a median (cold review B1).** The first version compared the fastest short
  sample with the fastest long one. Its proofs failed 3 of 40 runs in review: on this hybrid
  CPU, absolute times come in two groups about 3× apart (fast and slow cores), and when the
  thread moves mid-measurement the fastest-of-each ratio can drop by that much. A pair's two
  halves run back to back on the same core under the same load, so the ratio survives the
  move; the median drops the pair a switch or burst lands in. 48 fresh processes, 4 at a
  time, nothing else running, same samples, both estimators:

  | rules | fastest / fastest | median of pairs |
  |---|---|---|
  | current, 4 shapes | 0.63–1.70 | 0.88–1.66 |
  | pre-77dd65b email, dotted | 4.75–9.56 | 6.00–6.45 |
  | pre-77dd65b credentials, hyphenated | 4.48–7.30 | 5.22–5.66 |
  | pre-77dd65b credentials, dotted | 3.65–7.72 | 5.17–5.33 |

  With 24 burner threads, 24 fresh processes, 4 at a time (re-run after the second review: the
  first try let the burners stop early; this one took 3,014 s against a 3,000 s burn, so only
  the last ~16 s ran without them): current 0.96–1.47, email/dotted 6.13–6.40,
  credentials/hyphenated 5.10–5.46. The second reviewer, with `pnpm gate` running beside
  it: current 0.87–1.54, quadratic 4.72–6.69.
- **Why 1,000 and 8,000 characters.** Below ~800 characters the credentials rule's bounded
  windows (`{0,256}`, `{0,512}`) are not yet full, so even the current rules look
  superlinear. Current rules, `x://` runs, 5 trials per base: 250 → 3.1–11.0, 500 → 1.7–2.8,
  1,000 → 1.0–1.3, 2,000 → 1.1–1.2. A 4× step left too little room in the first
  measurements (current up to 1.6, old rules down to 2.0); a 2,000-character base makes the
  proofs ~4× slower.
- **Blind spots** (review F4, written into the test comment): a quadratic rule is caught only
  once its cost at 1,000 characters is ≥ ~0.4× the linear rules' cost, and only on a shape
  that triggers it; a window under ~1,000 characters looks linear. In review, an unbounded
  email local part (4.5–6.2) and a credentials window raised to `{0,4096}` (3.9–4.1, on `x://`
  only) were caught, measured with the first estimator.
- **Repeat runs, all on the median-of-pairs code** (the test file as committed in bd51cbd;
  later commits change comments only). `redact.test.ts` 60 of 60 green, 15 batches of 4
  concurrent processes. Whole reporter unit suite 10 of 10 green (199 tests each, 27–30 s)
  under 24 burner threads that ran for the whole loop (killed by PID after it).
- **Residual risk (second review, FLAG 1).** The proofs are now the side more likely to
  flake: a proof passes only if all 3 medians are ≥ 3, and single pairs as low as 2.5 were
  seen. In review a credentials median reached 4.72 while the gate ran beside it. Margin to
  the limit stays ~1.6× on both sides; a rare CI failure of a proof would show as a red
  reporter unit step, not as "flaky in history" (node:test is not in Playnium history).
- **Node version.** All numbers are from Node 26.13.1 on Windows 11 (12 cores). CI runs Node
  22 on Linux; the PR's CI run is the evidence there (review F2). One green run does not
  establish a flake rate; Node 20 (the `engines` floor) is not measured by anyone.
- **Cost.** The guard on the current rules takes ~0.4 s idle, ~0.9 s under load; the two
  proofs ~6 s idle, up to ~12 s under load (3 measurements of a quadratic 8,000-character
  line each). Off the critical path: `node --test` runs files in parallel and the e2e files
  take up to 16 s.
