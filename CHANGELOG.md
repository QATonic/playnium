# Changelog

## Unreleased

### @playnium/fixtures 0.1.0
- `appIdle` — waits for the app's own fetch/XHR and DOM to settle; ignores patterns and long-lived streams.
- `gotoReady` — hydration-aware navigation with explicit `data-hydrated` contract, React/Next and Vue/Nuxt detection, `appIdle` fallback.
- `safeClick` — dead-click guard: retries when a click produces no mutation, navigation, or request.
- Strict-mode explainer — attaches `playnium-strict-mode.md` with visibility, viewport, scope, and a suggested locator.

### @playnium/reporter 0.1.0
- Append-only run history, cross-run flake scoring, failure clustering by normalized signature, single-file HTML report, `summary.json` for CI.
