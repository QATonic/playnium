# Testing strategy

**Last reviewed:** 2026-10-30 · **Enforced by:** `pnpm gate`, CI, `cold-reviewer`

We are a testing company. Our own tests are the product demo. Four layers, each with a
clear job; nothing ships without the layer that applies.

## Layer 1 — Unit (pure functions)

- **Where:** `packages/*/test/*.test.ts`, Node's built-in `node:test`, no framework deps.
- **What:** signature normalization, flake scoring, clustering, history store, TOTP, parsers.
- **Rule:** every normalization or scoring rule has a *pair* test — two inputs that must
  cluster/score the same, two that must not. A rule without a pair test is a FLAG in review.
- **Run:** `pnpm --filter @playnium/reporter test` (and fixtures once it has pure modules).

## Layer 2 — Eval harness (the contract)

- **Where:** `examples/flaky-demo`.
- **What:** every fixture has a scenario page, a `test.fail()` case in `naive.spec.ts`
  proving plain Playwright breaks, and a passing case in `playnium.spec.ts`.
- **Contract enforced by `scripts/check-eval.mjs`:** zero unexpected outcomes. A naive
  test that starts passing is a failure — it means the demo lost its flakiness or
  Playwright fixed the bug upstream; both require a human decision.
- **Determinism:** scenarios use fixed delays (`setTimeout(…, 1500)`) and seeded behavior,
  never randomness. A scenario must fail 10/10 on plain Playwright before it is merged.
- **Run:** `pnpm eval`.

## Layer 3 — Compatibility matrix

- **What:** the eval harness against Playwright `1.50`, `1.56` (agents era), `1.60`,
  and `latest`, on Chromium. Firefox and WebKit on `latest` only.
- **Why:** we peer-depend on `>=1.50`. A reporter interface or fixture typing change
  upstream must break our CI before it breaks a user.
- **Run:** CI matrix job, weekly and on release tags. Not on every PR (cost).
- **Status:** to be wired in M1-S10 follow-up; today CI pins one version.

## Layer 4 — Benchmarks

- **What:** `performance.md` budgets, measured by `pnpm bench` (X-S03).
- **Run:** nightly; `--check` fails on budget breach; results posted to the PR when a
  story touches hot paths (`initScript.ts`, `onTestEnd`, `renderHtml`, `store.ts`).

## What we do not do

- No snapshot tests of HTML output (too brittle); we assert on parsed content.
- No mocking of Playwright APIs in fixtures tests — the eval harness runs the real thing.
- No test that depends on network access beyond `localhost`.

## Review checklist (used by `cold-reviewer`)

- [ ] New fixture → scenario + naive fail + playnium pass present
- [ ] New rule → pair unit test present
- [ ] Hot path touched → bench numbers in PR description
- [ ] `pnpm gate` output pasted in PR
- [ ] README Limits updated when behavior changed

## Flakiness in our own suite

If any Playnium test is flaky, that is a P0: we cannot sell flake reduction with a flaky
suite. The reporter runs on our own CI; a non-zero "flaky in history" on `main` blocks
releases.
