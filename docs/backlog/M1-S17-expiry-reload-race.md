---
id: M1-S17
title: auth expiry — the repeated navigation interrupts the test's next goto
module: 1
epic: auth
status: review
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

Found on CI (2026-12-13): `main` is red since the merge of #38, and every branch after it,
at `pnpm eval:stress`:

```
auth: a 403 the test expects is not an expiry (M1-S02) › one extra login proves it is the app's answer
Error: page.goto: Navigation to "http://localhost:4310/forbidden" is interrupted by another
navigation to "http://localhost:4310/forbidden"
```

After a re-login, `authExpiry.ts` repeats the navigation that hit the expiry with
`void page.goto(signal.retryUrl)`, not awaited, so teardown never waits on it. A test that
navigates right after (here: as soon as the `signed in again` annotation appears) races it,
and Playwright aborts the test's `goto` with "interrupted by another navigation". That is a
user-facing defect, not only an eval flake: any suite whose next step is a `goto` can hit it.
Seen in 3 of 5 CI runs on 2026-12-13 (Linux runners); never locally on Windows.

## Scope

`packages/fixtures/src/authExpiry.ts` (the repeat after re-login), its eval in
`examples/flaky-demo`, and the fixtures README expiry section. The option is the human's pick below.

## Decision needed

How Playnium's repeat and the test's own navigation coexist (public behavior of M1-S02):
- A. Await the repeat inside the response handler before noting "signed in again", and let
  the test's navigation wait for it (Playnium-held navigation promise per page).
- B. Do not repeat the navigation at all; note that the page still shows the expired
  response and let the test navigate (simpler, changes M1-S02's documented behavior).
- C. Repeat only when the test has not navigated within a short window — rejected up front:
  timing-based.

Decided (human, 2026-12-13): **keep the reload and close the eval race.** Option A as first
written is not possible: making the test's own `page.goto` wait for Playnium's reload means
patching `Page` (rule 1). Two other options were offered and not taken: no reload at all
(drops M1-S02's promise), and re-requesting expired navigations inside a `context.route` (no
race, but it turns the HTTP cache off and routes every request through Node).

## Acceptance criteria

Amended after the decision (the first draft asked for a goto right after the re-login to
never fail, which only option A could give):

- [x] Playnium notes `reloaded /path` only once its reload has finished; a reload that another
      navigation replaced is noted without its error text (it holds the full URL); a closed page
      is not noted; teardown still never waits on the reload (unit tests)
- [x] The 403 eval waits for `reloaded /forbidden` before its own goto: red on the old build
      (the note never came), then 50/50 at `--repeat-each=50 --workers=8`, three times
- [x] The existing M1-S02 evals keep passing; the README's expiry section and Limits say that
      a goto issued while the reload is in flight can fail, and what to wait for instead
- [x] `pnpm gate` and `pnpm eval:stress` green

## Notes

- Red: on the build before the fix, the 403 eval failed at the `reloaded /forbidden` poll
  (`Expected: true, Received: false`); the two new unit tests failed (`reloaded`, `did not finish`).
- 403 eval at `--repeat-each=50 --workers=8`: 50/50 three times. After the review fixes, the
  403 and 401 (now navigating again after `#user` shows) describes together: 150/150 twice.
  One earlier 50-run on a loaded machine (5 min instead of 45 s) had 8 poll timeouts, none of
  them "interrupted"; not reproduced since.
- Gate: fixtures 164/0, reporter 155/0, eslint-config 6/0; eval 88 + 13; frameworks 6 + 2.
  Stress: 264 + 39; frameworks 18 + 6. CI is the final check (the race only showed on Linux).
- Cold review: no BLOCK. Fixed: README said to wait for `reloaded` even when no reload runs;
  the `#user` advice had no eval; notes could land after `stop()`; a test created its
  rejection early; the eval matched the annotation by substring. Open, for the next API
  review: `playnium:auth` descriptions are now something users match on.

