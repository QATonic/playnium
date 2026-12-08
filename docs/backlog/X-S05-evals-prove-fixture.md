---
id: X-S05
title: Evals that prove the fixture — explainer output check, synchronous post-conditions
module: X
epic: quality
status: in-progress
size: S
agent: fixture-author
blocked-by: [X-S04]
prd: docs/prd/01-readiness.md
---

## Why

Some green evals would stay green if the fixture did nothing:

- The strict-mode explainer eval is a `test.fail()` case that never checks the attachment —
  our own spec says "an assertion inside a test.fail() case proves nothing".
- `appIdle settles…` and `gotoReady falls back to appIdle…` follow the fixture with
  `toHaveText`, which auto-waits on its own, so a no-op `appIdle` passes.

## Scope

- Explainer: use the child-run pattern already used by the isolation teardown eval. Run a
  one-test Playwright project that triggers the `/duplicates` violation, then assert the
  produced `playnium-strict-mode.md` lists both candidates and a verdict that names the
  off-canvas duplicate.
- Replace auto-waiting assertions after a readiness fixture with synchronous reads
  (`textContent()`, `count()`), as `fetch-replaced` already does.
- Add the rule to `docs/testing.md` and the `cold-reviewer` checklist.

## Acceptance criteria

- [ ] Temporarily making `attachStrictModeExplanation` a no-op makes the new explainer eval fail (show in PR)
- [ ] Temporarily making `appIdle` return immediately makes both busy-network evals fail (show in PR)
- [ ] `.claude/agents/cold-reviewer.md` checklist has the "post-condition is asserted synchronously" item
- [ ] `pnpm gate` green
