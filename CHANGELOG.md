# Changelog

## Unreleased

### @playnium/fixtures 0.1.0
- `appIdle` — waits for the app's own fetch/XHR and DOM to settle; ignores patterns and long-lived streams.
- `gotoReady` — hydration-aware navigation with explicit `data-hydrated` contract, React/Next and Vue/Nuxt detection, `appIdle` fallback.
- `safeClick` — dead-click guard: retries when a click produces no mutation, navigation, or request.
- Init-script hardening — `window.__playnium` is frozen with state in a closure; stored URLs drop query strings and fragments (`ignore` patterns now match the stripped URL); calls through a `window.fetch` assigned after load are still tracked; a foreign `window.__playnium` is left alone and the helpers no longer wait on it.
- `playnium.auth` — sign in once per worker through your login API and start every test signed in; the session is applied through Playwright's `storageState` option and written owner-only under `.playnium/auth/`. New exported type `AuthOptions`.
- `isolation` — worker-scoped fixture with a per-worker `id`, `tag` and `prefix(name)` for keeping backend data apart, plus `setup`/`teardown` hooks under the new worker-scoped option `playniumWorker.isolation`. `PLAYNIUM_RUN_ID` sets the run part of the id. New exported types `Isolation`, `IsolationOptions`, `PlayniumWorkerOptions`, `PlayniumWorkerFixtures`.
- Strict-mode explainer — attaches `playnium-strict-mode.md` with visibility, viewport, scope, and a suggested locator.

### @playnium/reporter 0.1.0
- Redaction: emails, JWTs, bearer/basic tokens, AWS key ids, secret-looking query parameters and URL credentials in error text are replaced with `[redacted:<kind>]` before anything is stored; `redact.patterns` adds custom rules. Best-effort.
- Append-only run history, cross-run flake scoring, failure clustering by normalized signature, single-file HTML report, `summary.json` for CI.
