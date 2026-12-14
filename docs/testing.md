# Testing strategy

**Last reviewed:** 2026-11-30 (CTO review) · **Enforced by:** `pnpm gate`, CI, `cold-reviewer`

We are a testing company. Our own tests are the product demo. Four layers, each with a
clear job; nothing ships without the layer that applies.

## Layer 1 — Unit (pure functions)

- **Where:** `packages/*/test/*.test.ts`, Node's built-in `node:test`, no framework deps.
- **What:** signature normalization, flake scoring, clustering, history store, TOTP, parsers.
- **Rule:** every normalization or scoring rule has a *pair* test — two inputs that must
  cluster/score the same, two that must not. A rule without a pair test is a FLAG in review.
- **Run:** `pnpm --filter @playnium/fixtures test` and `pnpm --filter @playnium/reporter test`
  (both are in `pnpm gate`).

## Layer 2 — Eval harness (the contract)

- **Where:** `examples/flaky-demo`; real React, Vue and Angular SSR pages in `examples/frameworks` (X-S06, X-S08, X-S09).
- **What:** every fixture has a scenario page, a `test.fail()` case in `naive.spec.ts`
  proving plain Playwright breaks, and a passing case in `playnium.spec.ts`.
- **Contract enforced by `scripts/check-eval.mjs`:** zero unexpected outcomes. A naive
  test that starts passing is a failure — it means the demo lost its flakiness or
  Playwright fixed the bug upstream; both require a human decision.
  A fix to Playnium's own behavior (no Playwright pain point) gets a passing regression case
  without a naive counterpart, as the X-S02 hardening cases do.
- **Determinism — event-gated, never parse-time timers.** The failure window of a scenario
  must open on an event only the test causes (its click, a request the server holds), not on
  a timer started while the page parses. A parse-time `setTimeout(…, 1500)` was the 2026-11-30
  P0: under parallel load `goto` resolved after the timer and the naive case passed (3/15 red
  at `--workers=8`). Server-held responses and fixed delays *after* such an event are fine.
  No randomness. A scenario must fail 10/10 on plain Playwright at `--workers=8` before merge.
- **A naive case declares why it fails.** `test.fail()` passes on any failure, so every
  naive case passes `failsWith(/pattern/)` (an `eval:expected-error` annotation) and
  `scripts/check-eval.mjs` matches each of its failures against the pattern, using
  Playwright's JSON report. A broken scenario (404, crashed server) then fails the eval
  instead of counting as the pain point.
- **The eval must prove the fixture.** The post-condition after a readiness fixture is
  asserted **synchronously** (`textContent()`, `count()`), never with an auto-waiting
  `expect(...).toHaveText()` that would pass on its own. A feature whose output only exists
  after teardown (the strict-mode explainer) is checked from a child Playwright run
  (`nestedRun` in `playnium.spec.ts`, used by the explainer and isolation-teardown evals),
  which reads the child's JSON report and attachments; a `test.fail()` case proves nothing about our output. Each
  story PR shows that making the fixture a no-op turns its eval red.
- **Run:** `pnpm eval`; `pnpm eval:stress` (`--repeat-each=3 --workers=8`, judged by `check-eval.mjs
  --repeat-each=3`)
  runs in CI after the gate.

## Layer 3 — Compatibility matrix

- **What:** the eval harness against Playwright `1.50`, `1.56` (agents era), `1.60`,
  and `latest`, on Chromium. Firefox and WebKit on `latest` only.
- **Why:** we peer-depend on `>=1.50`. A reporter interface or fixture typing change
  upstream must break our CI before it breaks a user.
- **Run:** CI matrix job, weekly and on release tags. Not on every PR (cost).
- **Status:** not wired. CI runs Playwright 1.63 on Chromium only, so the `>=1.50` peer
  range is a claim, not a tested fact. Needs a story before M-D′ (`0.2.0`).

## Layer 4 — Benchmarks

- **What:** `performance.md` budgets, measured by `pnpm bench` (X-S03).
- **Status:** built (X-S03). `pnpm bench` runs `scripts/bench/index.mjs`, which reads the
  budgets from `performance.md`'s table; P-9 to P-11 are left to the eval. Its parser and
  runner have their own tests (`node --test scripts/bench`), run by the nightly job, not the gate.
- **Run:** nightly (`.github/workflows/bench.yml`, also by hand from the Actions tab);
  `--check` fails on budget breach; the table is pasted into the PR when a story touches hot
  paths (`initScript.ts`, `onTestEnd`, `renderHtml`, `store.ts`).

## What we do not do

- No snapshot tests of HTML output (too brittle); we assert on parsed content.
- No mocking of Playwright APIs in fixtures tests — the eval harness runs the real thing.
- No test that depends on network access beyond `localhost`.

## Review checklist (used by `cold-reviewer`)

- [ ] New fixture → scenario + naive fail + playnium pass present
- [ ] Scenario is event-gated (no parse-time timer opens the failure window)
- [ ] Post-condition after the fixture is asserted synchronously; no-op fixture → eval red (shown in PR)
- [ ] A fixture that acts on the page (clicks, navigates, submits) never repeats an action that may already have taken effect
- [ ] New rule → pair unit test present
- [ ] Hot path touched → bench numbers in PR description
- [ ] `pnpm gate` output pasted in PR
- [ ] README Limits updated when behavior changed

## Flakiness in our own suite

If any Playnium test is flaky, that is a P0: we cannot sell flake reduction with a flaky
suite. The reporter runs on our own CI; a non-zero "flaky in history" on `main` blocks
releases. CI restores and saves `.playnium/history.jsonl` with `actions/cache` (M4-S09), so
"flaky in history" there covers earlier CI runs too; `eval:stress` is still the check that
runs every scenario several times in one go.

A gate that passes in CI but fails on a developer machine is a flaky gate. Run
`pnpm eval:stress` locally before setting a story to `review`.
