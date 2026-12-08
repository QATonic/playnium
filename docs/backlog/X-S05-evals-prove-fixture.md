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

- [x] Temporarily making `attachStrictModeExplanation` a no-op makes the new explainer eval fail (show in PR)
  — mutant: `attachStrictModeExplanationFromPages` (which `attachStrictModeExplanation` and the fixture call) returns at once → `duplicates: the strict-mode explainer marks the off-canvas duplicate…` fails: `playnium-strict-mode.md attached`, `Received: undefined`.
- [x] Temporarily making `appIdle` return immediately makes both busy-network evals fail (show in PR)
  — mutant: `appIdle` returns at once → both fail with `Expected: "loaded"`, `Received: "loading…"`.
- [x] `.claude/agents/cold-reviewer.md` checklist has the "post-condition is asserted synchronously" item
  — item 2 (already added in the 2026-11-30 re-baseline); this story adds the `test.fail()` / after-teardown rule and points at `nestedRun`.
- [x] `pnpm gate` green
  — 107 + 49 unit tests; `[eval] PASS — 59 expected outcomes, 0 unexpected, 0 flaky; 6 naive failures matched`.

## Notes

- The nested-run code of the isolation-teardown eval is now a shared `nestedRun` helper in
  `playnium.spec.ts`; temp folders are `.tmp-nested-*` (was `.tmp-isolation-*`). The child
  run also writes a JSON report, which is how the explainer eval finds the attachment.
- Also made synchronous: `hydration: gotoReady waits…` (reads `data-hydrated` right after
  `gotoReady`) and `foreign-global: page code that overwrites…` (the point there is that
  `appIdle` returns; the status text is static).
- **Scope wording:** "a verdict that names the off-canvas duplicate". `renderStrictReport`'s
  verdict names the candidate *in view* as the locator to use and calls the other one
  off-canvas; changing that text would be a fixture change, out of scope here. The eval
  checks the off-canvas one through its own section (`in viewport: false`, `Mobile toolbar`)
  and that the verdict recommends exactly the in-view candidate's locator.
- The eval count is unchanged: the old `test.fail()` explainer case became a passing case.
- Leftover `examples/flaky-demo/.tmp-isolation-*` folders from aborted older runs are no
  longer ignored by git; delete them if any show as untracked.
