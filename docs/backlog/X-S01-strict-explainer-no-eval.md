---
id: X-S01
title: Security — replace new Function() in strict-mode explainer with a locator-chain parser
module: 1
epic: security
status: in-progress
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

`strictMode.ts` evaluates Playwright's printed `aka` locator chains with `new Function()`
behind a regex allowlist. The allowlist is tight, but the input originates from page content
(accessible names), so this is a code-execution surface fed by the app under test
(security.md, T-2). It must go before any partner install.

## Scope

Parse the `aka` chain into a list of `{ method, args }` and apply each by calling the
corresponding `Locator` method directly. Supported: `getByRole`, `getByText`, `getByLabel`,
`getByPlaceholder`, `getByTestId`, `getByTitle`, `getByAltText`, `locator`, `filter`,
`first`, `last`, `nth`. Args are parsed as JSON5-like literals (strings, regex literals,
objects with string/boolean/number values). Anything else → candidate listed without details.

## Acceptance criteria

- [ ] `new Function` and `eval` do not appear in `packages/fixtures/src` (grep in `check-internals.mjs`)
- [ ] Unit tests: ≥ 12 real `aka` strings from Playwright output parse to the expected chain; 5 malformed/hostile strings (`'); process.exit(1); //`, template literals, nested calls) are rejected
- [ ] Existing eval (`duplicates: strict-mode explainer attaches a report`) still produces the same Verdict
- [ ] README Limits updated: unsupported chain shapes are listed, not evaluated
- [ ] `pnpm gate` green
