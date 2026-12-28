---
id: M4-S14
title: A run that executed no tests has no pass rate
module: 4
epic: report
status: review
size: S
agent: reporter-dev
blocked-by: [M4-S13]
prd: docs/prd/04-reporting.md
---

## Why

Ticket R03 of the external review of 0.1.0, reproduced. When the `webServer` exits at
startup, Playwright runs no tests and exits 1, but the report shows a 100% pass rate and
"No failures." `summary()` in `analyze.ts` returns 100 when nothing ran. The README mentions
the 100%; it is still the wrong number, and it raises the trend on exactly the runs that
were broken.

## Scope

- No pass rate when passed + failed + flaky + quarantined is 0: "n/a" in the text and a gap in
  the chart. All other rates are unchanged.
- A run-level error (`onError`: web server, global setup, no tests found) is shown in the HTML
  and the job summary: how many, and the first one's redacted headline.

## Decision needed (public API: human)

`summary()` is exported and returns `passRates: number[]`.

- **A. `passRates: (number | null)[]` (recommended):** honest, but a TypeScript caller doing
  arithmetic on it must handle `null`. Fits 0.2.0.
- **B. Keep `passRates` and add a second, nullable list.** Nothing breaks, but the exported
  100 stays wrong.

## Acceptance criteria

- [x] Eval (nested run whose `webServer` exits with code 7): exit 1; HTML and job summary say the run failed before any test ran and show the error; the rate is n/a. Red on 0.1.0: 100% and "No failures."
- [x] A run where every test is skipped exits 0 with n/a; a run where every test fails shows 0%; one where every test passes shows 100% (unit tests)
- [x] No matching tests, `--pass-with-no-tests` and a failing global setup each keep Playwright's exit code and show the right text
- [x] The first error is redacted (a token in it does not reach either output)
- [x] Empty runs already in a history file render as gaps
- [x] README's `webServer` limit is updated
- [x] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Failing a run because every test was skipped.

## Notes

- **Decision (human, 2026-12-28):** A: `passRates: (number | null)[]`, for 0.2.0.
- The text is "Run failed and no test ran", not "before any test ran": a failing global teardown
  after a run of skipped tests comes later. An interrupted or timed-out run does not say it,
  because a test in flight when it stopped may have no record.
- **Cold review (2026-12-28):** no blockers. The new line could push the job summary past 2 KB with
  emoji or CJK text, so texts are now shortened once the rows are down to one. The gap's tooltip
  is "no test result", true for a timed-out run as well.
- **Gate (2026-12-28, Windows, steps one by one):** 174 + 258 + 6 unit tests; eval 105 expected,
  0 unexpected; stress 315 expected, 0 unexpected; frameworks 16 and 48. The all-skipped run was
  also checked for real, on Playwright 1.50 and 1.66, in the cold review.
- `summary.json` has no field for the run-level error; that would be another public change.
  `reasons` already contains `global_error` (M4-S13).
