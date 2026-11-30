---
id: X-S04
title: Eval determinism — gate the hydration scenario on events, not page-load timers
module: X
epic: quality
status: review
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

The eval harness is itself flaky, which `docs/testing.md` calls a P0 for a flake-reduction
product. `/hydration` attaches its click handler with `setTimeout(…, 1500)` started while the
page parses. Under parallel load `page.goto` resolves later than that, so the "dead" click
lands after hydration: the naive test passes (unexpected) and the `safeClick` test sees
`attempts: 1`. Measured in the 2026-11-30 review on `origin/main`: `-g hydration
--repeat-each=5` → 15/15 green at `--workers=1`, **3/15 red at `--workers=8`**; the full gate
failed on a developer machine. CI hides it because the hosted runner has few cores.

## Scope

- Demo app: the hydration "bundle" is served by the server and released by an **event**,
  not a timer started at parse time:
  - released 300 ms after the page reports its first `pointerdown` (capture-phase beacon to
    `/api/_hydration/clicked`), so a click can never land on a hydrated button;
  - otherwise released 2 s after the `load` event, so flows that never click (e.g.
    `gotoReady`) still hydrate.
- Audit every other scenario for timers started before the step under test; convert them
  the same way or document why they are load-independent.
- CI: add a stress step that runs the eval at high parallelism.

## Acceptance criteria

- [x] `pnpm --filter @playnium/example-flaky-demo exec playwright test --repeat-each=10 --workers=8` → 0 unexpected outcomes, run 3 times on a developer machine (paste output in PR) — final design: 330/330 expected, 0 unexpected, 0 flaky in each of 3 runs (81 s, 130 s, 86 s) on Windows 11; outputs in the PR
- [x] `naive` hydration test fails for the documented reason in every repetition (assert the failure is the `toHaveCount` timeout, not a navigation error) — enforced by the gate: every naive case declares `failsWith(/…/)` and `check-eval.mjs` matches each failure against it from Playwright's JSON report (150 checks, 0 mismatches across the 3 runs; a sabotaged pattern makes the eval FAIL). The premise (the click lands before hydration) is asserted every run by a plain-Playwright case in `playnium.spec.ts`
- [x] `playnium` safeClick hydration test reports `attempts > 1` in every repetition — the case asserts it and passed 30/30
- [x] `.github/workflows/ci.yml` runs `pnpm eval:stress` (`--repeat-each=3 --workers=8`) after `pnpm gate` — exit-code verdict with `--reporter=dot` and a separate `--output`, because the Playnium reporter merges repetitions (new story M4-S10); local run: 99 passed
- [x] `examples/flaky-demo/README.md` explains the release rule per scenario ("Why each scenario is deterministic")
- [x] `docs/testing.md` Layer 2 determinism rule is satisfied by every scenario (checklist in PR) — only `/hydration` used a parse-time timer; the other naive cases fail for load-independent reasons (table in the demo README)
- [x] `pnpm gate` green — local: 66 + 49 unit tests, internals OK, backlog OK, `[eval] PASS — 33 expected outcomes, 0 unexpected, 0 flaky; 5 naive failures matched their declared reason`; `pnpm eval:stress` 99 passed

**As built (recorded after review):** the release is client-side, not a server-held bundle
with a click beacon. A request on the click would count as a `safeClick` reaction, and a
document-level `pointerdown` listener would make every element look handled to M1-S11. The
page hydrates 300 ms after the first `click` event and never on its own; `?hydrate=on-load`
keeps a 2 s post-load timer for the `gotoReady` case only. Two earlier triggers lost: a
`load` + 2 s fallback (caught once locally), and `pointerover`, which headless Chromium on
Linux synthesizes when the page appears under the idle pointer (CI run 46305057347: 8
hydration failures in `eval:stress`; the trace shows a 31 ms click on an already hydrated
button). The click trigger costs M1-S11 a rework (see its Notes).

## Out of scope

Making Playwright itself faster; changing any fixture in `packages/`.

## Notes

The default `/hydration` page has no remaining time dependency: hydration cannot start
before the test's own click. Only `?hydrate=on-load` keeps a timer, and the `gotoReady` case
that uses it waits for the attribute. If a scenario cannot be made event-gated, it must say
so in the README.
