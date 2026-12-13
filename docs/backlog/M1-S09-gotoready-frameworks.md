---
id: M1-S09
title: gotoReady — Svelte/SvelteKit and Angular hydration fingerprints
module: 1
epic: readiness
status: in-progress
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

- [ ] Demo app gets two static pages mimicking each framework's markers with a delayed flip (no framework install)
- [ ] `playnium.spec.ts` asserts `gotoReady` returns `hydrated:svelte` and `hydrated:angular`
- [ ] A page with neither marker still returns `appIdle` (regression test)
- [ ] README detector table updated; Limits updated
- [ ] `pnpm gate` green

## Notes

Builds on M1-S13: detection is by fingerprint, element ids are only where to look. Static
marker pages prove the detector logic; real-framework evals for React/Vue are X-S06, and the
same approach should follow for Svelte/Angular once X-S06 has settled the pattern.

Verify marker names against current framework source before implementing; cite the
file in the README.
