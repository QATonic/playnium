---
id: M1-S11
title: safeClick — retry only provably dead clicks; never re-click a handled control
module: 1
epic: readiness
status: review
size: M
agent: fixture-author
blocked-by: [X-S04]
prd: docs/prd/01-readiness.md
---

## Why

`safeClick` infers "dead" from "no DOM mutation, navigation or request within 750 ms". The
2026-11-30 review reproduced both failure directions:

- **Double submit (P0).** A working Pay button whose effect is a debounced beacon was
  clicked twice → **2 orders**. Any handler whose effect is delayed or internal gets
  re-clicked. `strict: false` (the documented mitigation) does not stop the retry.
- **False success (P0).** A button with no handler next to a ticking clock returned
  `{ attempts: 1, reaction: "mutation" }`. Mutations and requests are counted page-wide, so
  heartbeats, tickers and live feeds mask dead clicks.

The retry decision must not depend on side effects we may fail to observe.

## Scope

Decide "dead" from **whether anything could handle the click**, not from what happened after:

- Init script records click-capable listeners: `addEventListener`/`removeEventListener` for
  `click`, `pointerdown`/`pointerup`, `mousedown`/`mouseup`, `touchstart`/`touchend`
  (per-target counts in a `WeakMap`, never the listener itself).
- An element is **handled** if any node on its composed path (through shadow hosts, up to
  `window`) has such a listener or an `on<type>` handler, or the element has a native default
  action (`a[href]`, submit/reset buttons inside a form, `label`, `summary`, checkbox/radio,
  `select`, `[contenteditable]`).
- `safeClick`:
  1. If the target is **not handled**, wait (poll ≤ `reactionMs × attempts`) for it to
     become handled, then click once. Never handled → strict: throw "no handler attached".
  2. If it **is handled**, click exactly once. Never re-click. Observed reactions are
     reported, not used to decide retries.
  3. Reaction detection for reporting is scoped: mutations inside the target's subtree or
     ancestors, requests started after the click, URL change.

## Decision needed (public API — human)

`SafeClickResult.reaction` gains `'handled'` (a handler existed, nothing observable within
`reactionMs`, not retried) and `attempts` keeps meaning "clicks sent" (now 1 or 2).
Alternative: keep the union and map `'handled'` → `'none'` with `strict` throwing. The
proposal is the new member: it is the honest name for what happened.

**Decided 2026-11-30 (human):** add `'handled'`; `attempts` keeps meaning "clicks sent".
Because `safeClick` now waits for a handler before its only click, `result.attempts` is
always 1 and the `attempts` option only scales the wait budget (`reactionMs × attempts`).
The option keeps its name; renaming it is a separate API decision.

## Acceptance criteria

- [x] New demo page `/double-submit`: handler sends a beacon after 1 s and changes no DOM. `playnium.spec.ts`: `safeClick` → server counts exactly **1** order, `reaction: 'handled'` — the case also asserts the page's handler ran exactly once (beacon after 2 s, far past the 750 ms window). Red on the old build: extra clicks
- [x] New demo page `/busy-dead`: unhandled button + 100 ms ticking clock. `safeClick({ attempts: 2, reactionMs: 300 })` throws "no handler attached" (strict) and never reports success — no click is sent, asserted through a `window`-level click counter on the page (`window` is not counted as a handler). Red on the old build: resolved with `reaction: 'mutation'`. A second case documents `strict: false`: exactly one click, the clock reported as `'mutation'`
- [x] ~~Existing `/hydration` safeClick eval still passes with `attempts > 1`~~ Rewritten per the Notes: `/hydration` is re-gated (server-held bundle released by the test) and its `safeClick` eval asserts "waited, then clicked once": `safeClick` starts while the bundle is held and the test releases it afterwards, result `{ attempts: 1, reaction: 'mutation' }`, one item (synchronous). A plain click at that moment is dead (the naive case and the plain-Playwright scenario check; replacing `safeClick` with a plain click in this case: 20/20 red, cold review). A further case covers hydration that replaces the node (`?swap=1`)
- [x] Unit tests for the composed-path rule: listener on ancestor, on shadow host, `onclick` attribute, `a[href]`, submit button in form, plain `div` → not handled — `packages/fixtures/test/handledRule.test.ts`, 12 tests (also slots, `popovertarget`/`commandfor`, window excluded) on fake nodes against the exact page-side source; the same rule on real DOM in two `listener hook` eval cases
- [x] Init-script overhead stays inside P-1 (`docs/performance.md`); bench numbers in PR — init script ≤ 0.1 ms; `load` median +0.2–0.3 ms over the previous script (40 interleaved loads × 2 runs). Numbers in `performance.md` and the PR
- [x] README: hero example no longer uses a payment button; Limits say: a click-tracking listener on `document`/`window` makes every element "handled", so `safeClick` then clicks once and never retries (fails safe) — hero is "Show specs"; Limits cover `document` (fails safe) and say why `window` is not counted
- [x] `pnpm gate` green — 78 + 49 unit tests, internals OK, backlog OK, `[eval] PASS — 39 expected outcomes, 0 unexpected, 0 flaky; 5 naive failures matched their declared reason`; `pnpm eval:stress` 117 passed; the new cases at `--repeat-each=10 --workers=8` 100 passed

**As built (deviations from Scope, recorded here):**

1. **The walk stops at `document`, not `window`.** Taking an element handle in the main
   world makes Playwright add capture-phase click listeners to `window` (its hit-target
   checks); counting them made every element look handled. A window-level listener says
   nothing about one control anyway. An eval case fails if Playwright ever moves them lower.
2. **Listener bookkeeping is exact, not plain counts:** per node, a `WeakSet` per (type,
   capture), so a duplicate add or a remove of something never added changes nothing, as in
   the DOM. Listeners are held weakly, never called, read or exposed. `once` listeners that
   fired and `AbortSignal` removals stay counted: over-counting only means one click without
   waiting.
3. **Reaction reporting stays page-wide** (minus `<html>`/`<body>` attribute flips). DOM
   position cannot tell "the list next to the button grew" from "the clock next to it
   ticked", and reactions no longer decide anything. README Limits says so.
4. **At most one click.** With the wait before the click there is no case for a second one,
   so `result.attempts` is always 1 and the `attempts` option only scales the wait.
5. **The wait follows the locator.** A handle pins one node; when it leaves the document
   (hydration that replaces the node), the locator is resolved again within the same budget.
   Found by the cold review: the first version threw on a working, replaced button.
6. **The composed path includes `assignedSlot`**, and `popovertarget`/`commandfor` buttons
   count as native actions (cold review).
7. **The rule is a page-side string** (`handledRule.ts`) that the init script embeds and the
   unit test loads with `node:vm` (test code; `src` evaluates nothing).
8. **P-7** (≤ 30 ms over a plain click) was already breached before this story (~51 ms);
   the new version is ~53 ms after folding the handler check and counter snapshot into one
   round trip. Recorded in `performance.md`; the human accepted the breach until X-S03
   (2026-12-01).

## Out of scope

Keyboard activation; drag gestures.

## Notes

**The `/hydration` scenario (X-S04) must be re-gated in this story.** The page schedules
hydration from a `document`-level `click` listener, which this story's composed-path rule
would read as "every element is handled": a listener-aware `safeClick` would click once and
never retry. Replace the trigger with one that is not a click-type listener **and** that the
browser never synthesizes. Not `pointerover` (headless Chromium on Linux fires it when the
page appears under the idle pointer, which broke CI) and not a load timer. A candidate: the
server holds the hydration bundle until the eval releases it with a request. The eval
criterion then becomes "waited, then clicked once" instead of `attempts > 1`. Also: the
page flips `data-hydrated` on `<html>`, which is an ancestor of the target. If scoped
reaction detection counts ancestor attribute changes, keep the `<html>`/`<body>` exclusion
from `initScript.ts` or hydration will be read as a reaction.


React ≥17 delegates to the root container and attaches listeners at `hydrateRoot()`; before
that call the target is unhandled (we wait), after it React replays early events. React 16
and jQuery delegate to `document`: covered, but see the Limits note above.
