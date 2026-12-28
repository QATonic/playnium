---
id: M1-S18
title: ESLint preset — catch missing await on page and locator actions
module: 1
epic: hygiene
status: todo
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

Ticket L01 of the external review of 0.1.0, reproduced. Our README says the preset catches "a
missing `await` on an action or a web-first assertion". It catches the assertion only: an
unawaited `page.goto`, `page.click`, `locator.click` or stored-locator click gets no error.
The claim is wrong, and dropped actions are the mistake M1-S06 set out to stop.

The review proposes an optional type-aware preset. A lighter fix exists: the plugin's own
`includePageLocatorMethods` option, off by default. Tried on 2026-12-28 with plugin 2.12.2 on
the review's samples: all four actions are reported, the clean sample stays clean, and
awaited, returned and `Promise.all` calls are not reported.

## Scope

- Turn the option on in the preset, or as decided below.
- Correct the README row either way: say exactly what is and is not caught.

## Decision needed (preset behavior and peer range: human)

- **A. Turn the option on (recommended).** No parser or TypeScript project needed. The option
  is in plugin 2.10.0 and not in 2.9.0, whose rule schema should reject it, so the peer range
  rises from `>=2` to `>=2.10`. Suites that pass today can get new errors: a minor-version change.
- **B. A separate type-aware preset** (`@typescript-eslint/no-floating-promises`). Catches any
  promise, including Page Object methods and Playnium's helpers, but needs a TypeScript
  project and one more optional peer.
- **C. README correction only.**

A does not rule out documenting B as a recipe.

## Acceptance criteria

- [ ] A fixture file with unawaited `page.goto`, `page.click`, chained and stored `locator.click`, and `toBeVisible` gives one missing-await error per line. Red on 0.1.0: one error in total
- [ ] Awaited, returned, `await Promise.all([...])` and `const p = page.waitForResponse(…); … await p` give none
- [ ] The preset still loads for plain JavaScript with no TypeScript installed, from ESM and CommonJS
- [ ] The oldest plugin version in the peer range loads the preset (checked by installing it)
- [ ] `pnpm lint` passes on this repo, with any real missing await it finds fixed
- [ ] The README says what is still missed (see Notes) and gives the type-aware recipe for it
- [ ] CHANGELOG says the preset reports more; `pnpm gate` green

## Out of scope

- A Playnium rule of our own for missing awaits.

## Notes

- Known gaps and noise of the option, from the same trial:
  - `void page.click(…)` is reported;
  - a DOM `document.body.click()` is reported (a false positive);
  - an unawaited call to a Page Object method is not.
- From the rule's source, unawaited `safeClick(…)`, `gotoReady(…)` and `appIdle(…)` are not
  reported either: they are not method calls. Confirm it in the fixture file.
