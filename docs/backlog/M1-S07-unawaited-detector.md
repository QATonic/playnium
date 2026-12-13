---
id: M1-S07
title: Unawaited assertions in the reporter (was runtime unawaited-promise detector)
module: 1
epic: hygiene
status: review
size: M
agent: reporter-dev
blocked-by: [M1-S06]
prd: docs/prd/01-readiness.md
---

## Why

Lint misses helpers and dynamic calls. A test that ends with a Playwright promise still
pending passed before its assertion ran.

## Scope

An `auto` fixture that wraps the `page` and `expect` entry points' promise-returning
methods, tracks created promises, and at test end attaches a warning listing any still
pending (with the call site from `new Error().stack`). Warn by default; `strict: true`
fails the test.

## Decision needed

Checked first: Playwright 1.63 has no unawaited-call warning of its own. Three points of the
Scope touch the public API or a rule, so a human picks before implementation:

1. **No `auto` fixture.** An auto fixture that wraps `page` creates a page in every test,
   which breaks P-10 (a test that uses only `request` launches no browser; the `api-only`
   eval project). Proposal: track inside the existing `page` and `context` overrides.
2. **What is wrapped.** The acceptance case is `expect(locator).toBeVisible()` with no `await`,
   so the `expect` that `@playnium/fixtures` exports would become a Playnium wrapper of
   Playwright's (today it is Playwright's own, re-exported). Options:
   - A. `expect` only (`expect`, `expect.soft`, `expect.poll`, `expect.configure`). The
     `page` stays Playwright's own object. A missing `await page.click()` is left to the
     ESLint preset (M1-S06).
   - B. `expect` and `page`: `page` becomes a Proxy, and so does every Locator it returns.
     That covers `page.click()` too, but `page` is no longer the same object as
     `context.pages()[0]`, and the scope criterion "detect a page already proxied by another
     library" applies.
   - C. Not built: the ESLint preset covers it.
   Only tests importing `expect` from `@playnium/fixtures` are covered either way.
3. **The option.** Proposal: `playnium.unawaited: 'warn' | 'error' | 'off'`, default `'warn'`
   (the story says `strict: true`; one string matches `safeClick`'s style less than a flag
   does, so this is a pick).

**Decided (human, 2026-12-13): A, `expect` only.** The no-auto-page tracking and the
`playnium.unawaited` option shape go ahead as proposed, flagged in the PR.

**Found after the decision (probe against @playwright/test 1.63, plain Playwright):**
- An unawaited `expect(locator).toBeVisible()`, `expect(page).toHaveTitle()`, `expect.soft(...)`
  or `expect(response).toBeOK()` that is still pending at test end already **fails the test**:
  the context closes and the matcher rejects with "Received: undefined … session closed", at
  the right line but without saying the `await` is missing.
- An unawaited `expect.poll(() => 1).toBe(2)` or `expect(fn).toPass()` **passes silently**.

So criterion 2 ("with default it passes with the attachment") cannot hold for `toBeVisible`
without hiding Playwright's own failure. **Open (human):** retarget the criteria to the
silent-pass case (`expect.poll`/`toPass`), with the attachment also explaining the "session
closed" failures; or drop the story, since the ESLint preset's `missing-playwright-await`
reports all of these statically.

**Decided (human, 2026-12-13): retarget** to the silent-pass case.

**Found while implementing A (wrapped `expect`):** any wrapper function sits between the test
and Playwright's matcher, and Playwright takes an assertion's location from the first stack
frame outside its own packages. Every assertion's code frame and step location (HTML report,
trace) then point at Playnium's `dist/index.js` instead of the test's line, for every user.
Playwright hides library frames only through `setBoxedStackPrefixes` in
`playwright-core/lib`, which non-negotiable 1 rules out. The wrapper was not committed.

**Alternative found (public Reporter API, probe on 1.63):** Playwright reports each assertion as
a step (`category: 'expect'`) with the test's own `location`. An unawaited `expect.poll` or
`toPass` gets `onStepBegin` and no `onStepEnd` before `onTestEnd`; awaited ones end first.
So `@playnium/reporter` can list them, with the right line, for any `expect` (Playwright's
own included), at no runtime cost and with no API change in `@playnium/fixtures`. It cannot
attach to the test or fail it; `'error'` would fail the run from `onEnd`. **Decided (human, 2026-12-13): the reporter.**

## Acceptance criteria

Amended per the decisions above (the reporter design; the silent-pass case):

- [x] `playnium.spec.ts`: a run whose test leaves `expect.poll` or `toPass` unawaited gets it listed by `@playnium/reporter` (`summary.json` `unawaited`, the HTML report) with its line; the naive counterpart passes silently with plain Playwright
- [x] Default `'warn'` leaves every outcome as Playwright reports it; `unawaited: 'error'` fails a run whose tests all passed
- [x] Overhead ≤ 0.1 ms per tracked call: 0.12 µs per step event, 8.7 µs per attempt's `take()`, in the reporter process (`bench/unawaited.bench.ts`, `performance.md`)
- [x] ~~Does not wrap when `page` is already proxied~~: nothing is wrapped (decision)
- [x] README Limits: only passed attempts and assertions still running at test end; unawaited locator assertions already fail in Playwright; `Promise.race`/`any` false positive; the reporter lists, it does not attach or fail one test
- [x] `pnpm gate` green
  (gate: reporter 155/0, eval 88 + frameworks 6, 13 + 2 naive reasons; stress 264 + 18 passed)

## Notes

- Evals: two nested runs with the Playnium reporter (warn: listed with lines, awaited and
  failing-awaited tests not listed; error: exit 1 with every test passed). No-op proof: before
  the reporter change both failed (`unawaited` undefined; exit 0), commit c445158.
- A wrapped `expect` was built first and dropped (see Decision needed): it moved every
  assertion's location to Playnium's `dist`.
- Cold review: only passed attempts are read (a failed attempt can leave awaited assertions
  running); `'error'` overrides only a passed run; titles capped and cleaned; `summary.json`
  entries carry `project` and `repeatEachIndex`; the bench is committed. Kept as a documented
  false positive: `Promise.race`/`any` losers in a passing test. `blocked-by: [M1-S06]` is at
  `review` in the same batch.
- `nestedRun` moved to `examples/flaky-demo/tests/nestedRun.ts` (shared by both specs) and takes
  reporter options.
