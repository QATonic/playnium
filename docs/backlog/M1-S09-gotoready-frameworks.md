---
id: M1-S09
title: gotoReady — Svelte/SvelteKit and Angular hydration fingerprints
module: 1
epic: readiness
status: review
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

The Axelerant case (85 navigate-then-click sites, all flaky) was Svelte. Angular SSR is
common in enterprise. Both currently fall back to `appIdle`.

## Scope

Add detectors: SvelteKit (`document.body.__svelte` / `data-sveltekit-hydrated`, or the
`__sveltekit_*` global's `hydrated` flag), Angular (`ng-version` attribute plus
`getAllAngularRootElements()` returning ≥1 element). Detection only fires if the root
fingerprint exists; otherwise unchanged.

## Acceptance criteria

- [x] Demo app gets two static pages mimicking each framework's markers with a delayed flip (no framework install)
  (`/framework-shell?fw=angular|sveltekit`; hydration is a held dynamic `import()` after load)
- [x] `playnium.spec.ts` asserts `gotoReady` returns `hydrated:angular`, and `appIdle` (no claim) on a SvelteKit page (amended per decision B)
  (plus a naive Angular case; 10/10 at `--workers=8`)
- [x] A page with neither marker still returns `appIdle` (regression test)
  (`plain-app` evals from M1-S13, still green; unit tests: `ngh` alone and the SvelteKit global → `none`)
- [x] README detector table updated; Limits updated (with source citations)
- [x] `pnpm gate` green
  (gate: fixtures 160/0, eval 85 + frameworks 6, 12 + 2 naive reasons; stress 255 + 18 passed)

## Notes

Builds on M1-S13: detection is by fingerprint, element ids are only where to look. Static
marker pages prove the detector logic; real-framework evals for React/Vue are X-S06, and the
same approach should follow for Svelte/Angular once X-S06 has settled the pattern.

Verify marker names against current framework source before implementing; cite the
file in the README.

## Decision needed

Checked against current source (2026-12-13; `npm pack`, read only): none of the markers in
Scope exists as described.

- **SvelteKit 3.5.2 / Svelte 5.61.** No `document.body.__svelte`, no `data-sveltekit-hydrated`,
  no exposed `hydrated` flag (`hydrated` is module-local, `runtime/client/client.js:341`).
  Presence: the `__sveltekit_<hash>` global (`__sveltekit_dev` in dev) that the server's
  inline script sets (`core/utils.js:25`, `runtime/server/page/render.js:452`). The only
  observable post-hydration effect: `_start` awaits `_hydrate` (`client.js:557`), then
  `_start_router()` (`:570`) adds a `click` listener on `<html>` (`:3139`; on the target
  element in embedded mode). Svelte 5 keeps handlers under `Symbol('events')` and its
  delegation roots in a module `Map`: nothing enumerable.
- **Angular 22.3.** `ng-version` is set on the root host by the server render too
  (`_debug_node-chunk.mjs:9607`), so it is presence, not hydration.
  `getAllAngularRootElements` is installed only by testability providers: `BrowserModule`
  or `provideProtractorTestingSupport()` (`platform-browser _browser-chunk.mjs:81-90, 290`);
  default standalone `bootstrapApplication` apps do not have it. Hydration removes `ngh`
  from a host when it reads that host's hydration info (`_debug_node-chunk.mjs:2487`), and
  the root is hydrated synchronously at bootstrap.

Options:

- **Angular:** ready = a root with `ng-version` and no `ngh`; waiting = `ng-version` + `ngh`
  (SSR with hydration). A client-only app has `ng-version` only once bootstrapped, so ready.
  SSR without `provideClientHydration()` is not distinguishable (destructive re-render).
- **SvelteKit, A:** waiting = `__sveltekit_*` global; ready = a `click` listener on `<html>`,
  read through Playnium's own listener bookkeeping (couples the detector to the init script;
  any other document-level click listener reads as hydrated).
- **SvelteKit, B:** no Svelte detector. The global is noted, `gotoReady` keeps returning
  `appIdle`, README Limits say why. Plain Svelte (no Kit) has no fingerprint at all either way.
- **SvelteKit, C:** drop Svelte from this story; Angular only.

**Decided (human, 2026-12-13): B** — no Svelte detector; README Limits say why. Angular as
above (the only option offered): `ng-version` + `ngh` waits, `ng-version` without `ngh` is
hydrated.

## Implementation notes

- No-op proof: before the detector, the Angular eval got `appIdle` (red run, commit aaa0ea7).
  Hydration arrives through a dynamic `import()` that `appIdle` does not wait for, so only
  the fingerprint can hold `gotoReady`.
- Cold review: a root-only rule says hydrated while a routed page's host still has `ngh`
  (every component host gets one). **Decided (human): the whole-page rule** — wait while any
  `[ngh]` is left outside `@defer` (`ngb`) or a root lacks `__ngContext__`; Angular is checked
  before React/Vue. The routed-page eval (root on release 1, route on release 2) failed
  against the root-only rule (click lost, commit 5d452ad) and passes now.
- Not verified in source: platform-server's call site of `annotateForHydration`. The rule
  does not depend on it: a root with no `ngh` waits for `__ngContext__` either way.
- Follow-up: X-S09, a real Angular SSR app with a lazy route in `examples/frameworks`.
- The SvelteKit eval (a characterization case) pins decision B: `gotoReady` returns `appIdle` while hydration is still
  held, and the page hydrates once released.
