---
id: M4-S13
title: One run decision, shown the same in every output
module: 4
epic: report
status: review
size: M
agent: reporter-dev
blocked-by: [M4-S11, M4-S12]
prd: docs/prd/04-reporting.md
---

## Why

Ticket R05 of the external review of 0.1.0. With `unawaited: 'error'`, a run whose only
problem is an unawaited assertion exits 1 while the GitHub job summary says "No failures."
`onEnd` writes the HTML, the job summary and `summary.json` first and works out the exit
status after, so no output can say what was decided. Checking the review found more of the
same: a run with only infrastructure failures says "No failures." under the HTML report's
clusters although a test failed, and a run with only quarantined failures says it in the job
summary.

## Scope

- One pure function computes the decision once, from: Playwright's status, unexpected and
  flaky tests, quarantine eligibility (M4-S11, M4-S12), global errors, tests that did not run,
  and unawaited assertions. `onEnd` returns its status from the same object.
- HTML, job summary, `summary.json` and the console line all show it. A failed run says "Run
  failed" and why, above the counts.
- "No failures." appears only when no test failed and the run passed.
- An excused run says so in every output, not only on stderr.

## Decision needed (public `summary.json` shape: human)

- **A. Add one block (recommended):** `decision: { inputStatus, effectiveStatus, reasons }`.
  `reasons` is an ordered list of fixed codes: `unexpected_failure`, `flaky_policy`,
  `infrastructure_failure`, `hook_failure`, `global_error`, `incomplete_run`, `interrupted`,
  `timed_out`, `unawaited_assertion`, `quarantine_applied`. Existing fields stay as they are.
- **B. A plus `schemaVersion: 2`,** as the review proposes. Consumers could check it, but
  nothing existing changes shape, and `summary.json` has never had a version.

## Acceptance criteria

- [x] Eval: an unawaited `expect.poll` under `unawaited: 'error'` exits 1, and the HTML, the job summary and `summary.json` all say the run failed and why. Red on 0.1.0: "No failures."
- [x] The same with a quarantined failure in the run: exit 1, and no output says it was excused
- [x] Table-driven unit tests cover each reason alone, several together (fixed order), and `warn` and `off`
- [x] A run with only infrastructure failures, and one with only quarantined failures, no longer say "No failures." anywhere
- [x] `interrupted` and `timedout` are kept as they are, never turned into passed or failed
- [x] Every key `summary.json` has in 0.1.0 is still there with the same meaning (snapshot); history lines are unchanged
- [x] The job summary still fits `SUMMARY_MAX_BYTES`; reasons and locations are redacted and escaped like other text
- [x] README documents the field and says to gate CI on the process exit code, because a reporter listed later can still change it
- [x] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Changing when a run passes or fails: M4-S11 and M4-S12 do that, this story reports it.
- Pass rate of an empty run (M4-S14).

## Notes

- **Decision (human, 2026-12-28):** A: one `decision` block in `summary.json`, no `schemaVersion`.
- **As built:** `src/decision.ts`. `decide` is pure and runs before anything is written; `onEnd`
  returns its `override`. The text is fixed words and counts, so there is nothing to redact or
  escape; locations stay in the lists that already had them.
- **Reasons:** `quarantine_applied` appears only on a passed run. Quarantined failures in a run that
  fails for something else are not a reason. `reasons` can be empty on a failed run (a reporter
  listed earlier failed it, for one); the text then says no test explains it.
- `veto.ts` now looks at every failing test, not only quarantined ones, so `hook_failure` is
  reported for ordinary tests too. No exit code depends on that.
- **Cold review (2026-12-28):** an excused *flaky* test still gave "No failures." and "(0)" on
  stderr; fixed with tests. An ordinary failure with one infrastructure attempt is only
  `unexpected_failure`. `merge-reports` exits 0 on a failed merged run (1.50 and 1.66), so the
  README names it as the exception to gating on the exit code.
- Old and new exit status compared over 290,304 input combinations: no difference.
- **Red run:** before the change both new evals stopped at their first check, the missing `decision`
  in `summary.json`; the old "No failures." text is from reading the old renderers.
- **Gate (2026-12-28, Windows):** 174 + 253 + 6 unit tests; eval 103 expected, 0 unexpected;
  stress 309 expected, 0 unexpected; frameworks 16 and 48. The steps were run one by one.
- The job summary snapshot gained the decision line, for a human to review.
