---
id: X-S04
title: Eval determinism — gate the hydration scenario on events, not page-load timers
module: X
epic: quality
status: in-progress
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

- [ ] `pnpm --filter @playnium/example-flaky-demo exec playwright test --repeat-each=10 --workers=8` → 0 unexpected outcomes, run 3 times on a developer machine (paste output in PR)
- [ ] `naive` hydration test fails for the documented reason in every repetition (assert the failure is the `toHaveCount` timeout, not a navigation error)
- [ ] `playnium` safeClick hydration test reports `attempts > 1` in every repetition
- [ ] `.github/workflows/ci.yml` runs `pnpm eval:stress` (`--repeat-each=3 --workers=8`) after `pnpm gate`
- [ ] `examples/flaky-demo/README.md` explains the release rule per scenario
- [ ] `docs/testing.md` Layer 2 determinism rule is satisfied by every scenario (checklist in PR)
- [ ] `pnpm gate` green

## Out of scope

Making Playwright itself faster; changing any fixture in `packages/`.

## Notes

The remaining time dependency is the latency between `page.goto` resolving and the click
(milliseconds). If a scenario cannot be made event-gated, it must say so in the README.
