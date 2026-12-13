---
id: M1-S17
title: auth expiry — the repeated navigation interrupts the test's next goto
module: 1
epic: auth
status: in-progress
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

## Acceptance criteria

- [ ] An eval in which the test navigates immediately after the re-login never fails with
      "interrupted by another navigation", 50/50 at `--repeat-each=50 --workers=8` (event-gated:
      the server holds the retried response until the test's own goto has started)
- [ ] The existing M1-S02 evals keep passing; the README's expiry section says what happens
- [ ] `pnpm gate` and `pnpm eval:stress` green on CI
