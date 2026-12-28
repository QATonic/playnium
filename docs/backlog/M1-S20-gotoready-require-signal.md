---
id: M1-S20
title: gotoReady — opt out of the quiet-window fallback
module: 1
epic: readiness
status: todo
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

Ticket F02 of the external review of 0.1.0. A server-rendered page with no framework
fingerprint yet looks like a plain page, so `gotoReady` falls back to `appIdle` and returns
before a late hydration: 3 premature clicks in 3 trials. The README tells you to use
`readySignal`, and that works. But nothing lets a team say "fail if you had to guess", and
the page with no fingerprint returns `'appIdle'` without any annotation. The review's React
case was not rerun here.

## Scope

- An opt-in way to make `gotoReady` throw instead of falling back, for both fallbacks: no
  fingerprint, and a fingerprint that never hydrated.
- The error says which detector ran, why it gave up, how long it waited, and to add
  `readySignal` or `data-playnium-ready`. No URL in it.
- The default does not change: same waits, same return strings, same annotation.

## Decision needed (public API: human)

- **A. `GotoReadyOptions.fallback: 'appIdle' | 'error'`, default `'appIdle'` (recommended).**
  Works per call and through the `playnium` option for a whole suite.
- **B. A boolean, `requireReady: true`.** Shorter, but leaves no room for a third policy.
- **C. No API: annotate the no-fingerprint fallback too.** Every plain page would then get one.

## Acceptance criteria

- [ ] New demo page: an unmarked page whose handler is attached when the test releases it (no timer). The naive case loses the click; with the strict policy `gotoReady` throws before any click
- [ ] With the strict policy, a page with `readySignal`, `data-playnium-ready` or a hydrated framework passes as before
- [ ] A fingerprint that never hydrates throws under the strict policy after `hydrationTimeout`; by default it keeps the fallback and the annotation
- [ ] Real React, Vue and Angular pages in `examples/frameworks` pass under the strict policy
- [ ] The option works per call, in `use.playnium` and in a file-level `test.use`
- [ ] The error text has no URL or query string (asserted)
- [ ] README: when to use it, next to `readySignal`
- [ ] `pnpm gate` green; `pnpm eval:stress` green

## Out of scope

- Longer default timeouts. No timeout proves that a quiet page is ready.
- New framework detectors.
