---
id: M1-S11
title: safeClick — retry only provably dead clicks; never re-click a handled control
module: 1
epic: readiness
status: in-progress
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

## Acceptance criteria

- [ ] New demo page `/double-submit`: handler sends a beacon after 1 s and changes no DOM. `playnium.spec.ts`: `safeClick` → server counts exactly **1** order, `reaction: 'handled'`
- [ ] New demo page `/busy-dead`: unhandled button + 100 ms ticking clock. `safeClick({ attempts: 2, reactionMs: 300 })` throws "no handler attached" (strict) and never reports success
- [ ] Existing `/hydration` safeClick eval still passes with `attempts > 1` (the first click was provably unhandled)
- [ ] Unit tests for the composed-path rule: listener on ancestor, on shadow host, `onclick` attribute, `a[href]`, submit button in form, plain `div` → not handled
- [ ] Init-script overhead stays inside P-1 (`docs/performance.md`); bench numbers in PR
- [ ] README: hero example no longer uses a payment button; Limits say: a click-tracking listener on `document`/`window` makes every element "handled", so `safeClick` then clicks once and never retries (fails safe)
- [ ] `pnpm gate` green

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
