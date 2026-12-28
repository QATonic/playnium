---
id: M1-S19
title: safeClick — say where the handler was found
module: 1
epic: readiness
status: todo
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

Ticket F01 of the external review of 0.1.0. An unrelated click listener on `document`, such as
analytics, makes every element count as handled. On a React page that hydrates late,
`safeClick` then clicks at once, the click is lost, and it returns `reaction: 'handled'`: the
review measured 3 lost orders in 3 trials. It clicks once and fails safe, as the README's
Limits say, but the result reads as success. The review's React case was not rerun here.

A `document` listener is also how some apps legitimately handle every click, so refusing it
would break them. The honest fix is to say how weak the evidence was.

## Scope

- The page-side rule (`handledRule.ts`) reports where it found the handler: the target, an
  ancestor or shadow host, `document`, or a native action. The nearest one wins.
- `window.__playnium` gains this as an addition; `handled()` keeps returning a boolean and
  `__v` stays 1.
- `safeClick` still clicks at most once. Whether and when it clicks does not change.

## Decision needed (public API: human)

- **A. A new result field plus an annotation (recommended):**
  `SafeClickResult.handledBy: 'target' | 'ancestor' | 'document' | 'native' | null`, and a
  `playnium:safeClick` annotation when only `document` handled the click and nothing was
  observed after it. `reaction` keeps its values.
- **B. The field only.** Nobody sees the weak case unless they read the result.
- **C. An opt-in option that also waits for a handler below `document`,** and throws without
  clicking when none appears. It would prevent the lost click, at the cost of one more option.
  Can be added to A.

## Acceptance criteria

- [ ] New demo page: a button whose handler arrives when the test releases it (no timer), plus an unrelated `document` listener from load. The naive case loses the click; the `playnium` case asserts the decided behavior and exactly one click
- [ ] Unit tests of the rule: target, ancestor, shadow host, `document` only, native action, and nearest wins when several apply
- [ ] An app that handles every click on `document` still works: one click, its effect happens, no throw by default
- [ ] A late response never causes a second click (request counter)
- [ ] A handler removed or replaced before the click is reported from the state just before the click
- [ ] The annotation contains no URL
- [ ] Init script stays within P-1 and `safeClick` within P-7 (`pnpm bench --only P-1,P-7` in the PR)
- [ ] README: the field, and an example that pairs `safeClick` with `readySignal` and asserts the outcome
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Deciding whether a click had its business effect: that is the test's assertion.
- Reading listener code, or guessing which listeners are analytics.
