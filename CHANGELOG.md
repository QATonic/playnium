# Changelog

## Unreleased

### Known issues (CTO review, 2026-11-30) — to be fixed before the first publish
- Reporter: clusters use the first error line only (M4-S03).

### @playnium/fixtures 0.1.0
- `appIdle` — waits for the app's own fetch/XHR and DOM to settle; ignores patterns and long-lived streams. `ignore` patterns also apply to requests already in flight, such as a long-poll opened during load (M1-S12).
- `gotoReady` — hydration-aware navigation with explicit `data-hydrated` contract, React/Next and Vue/Nuxt detection, `appIdle` fallback. A framework counts as present only on a fingerprint (React keys, `__NEXT_DATA__`/`self.__next_f`, `__vue_app__`, `__NUXT__`/`__NUXT_DATA__`), never on an element id: a page with `#app`/`#root` and no framework returns `'appIdle'` as soon as it is quiet instead of after the 10 s `hydrationTimeout`. When a fingerprinted page does run out of `hydrationTimeout`, the test gets a `playnium:gotoReady` annotation naming the detector (M1-S13).
- `safeClick` — dead-click guard: waits until something can receive the click (a click-type listener up to `document`, or a native action), then clicks exactly once and never again. Reports what it saw as `reaction`, including the new `'handled'`; with `strict` (default) a control with no handler is refused with `no handler attached` and not clicked. The `attempts` option now only scales the wait (M1-S11).
- Init-script hardening — `window.__playnium` is frozen with state in a closure; stored URLs drop query strings and fragments (`ignore` patterns now match the stripped URL); calls through a `window.fetch` assigned after load are still tracked; a foreign `window.__playnium` is left alone and the helpers no longer wait on it.
- `playnium.auth` — sign in once per worker through your login API and start every test signed in; the session is applied through Playwright's `storageState` option and kept in the worker's memory only; nothing is written to disk (M1-S16). New exported type `AuthOptions`.
- Options — a file-level `test.use({ playnium })` is deep-merged over the project's `playnium` instead of replacing it, so a file that sets one key keeps the suite's `auth` and `appIdle.ignore`. Plain objects merge key by key; arrays and other values replace; a key set to `undefined` wins, so `auth: undefined` still signs a file out. No exported type changes (M1-S14).
- `isolation` — worker-scoped fixture with a per-worker `id`, `tag` and `prefix(name)` for keeping backend data apart, plus `setup`/`teardown` hooks under the new worker-scoped option `playniumWorker.isolation`. `PLAYNIUM_RUN_ID` sets the run part of the id. New exported types `Isolation`, `IsolationOptions`, `PlayniumWorkerOptions`.
- Strict-mode explainer — attaches `playnium-strict-mode.md` with visibility, viewport, scope, and a suggested locator. Covers pages opened with `context.newPage()` too, and when no page shows the candidates any more it lists them without details instead of waiting out the test timeout (M1-S15).
- Pay only for what a test uses: the init script is installed through an override of Playwright's `context` fixture and the explainer runs in the `page`/`context` teardown, so a test that uses only `request` launches no browser. The internal `_playniumAuto` fixture is gone, and so is its key in the exported `PlayniumFixtures` type. A `context` override of yours that asks for `context` now runs after Playnium's (its init scripts run after ours); one that builds its own context still gets an instrumented `page` (M1-S15).

### @playnium/reporter 0.1.0
- History survives CI: every history line carries `schema: 1`; lines from a newer reporter are skipped and counted (`HistoryStore.skippedNewer`), never misread. The run summary prints `N runs in history`. README "History in CI" has cache recipes for GitHub Actions, GitLab and CircleCI; this repository's CI uses the first. New optional field `RunRecord.schema` (M4-S09).
- Honest flake score: an outcome flip counts only between two clean runs (`git.dirty: false`) of the same commit; a retry-to-pass always counts. Infrastructure failures (browser launch, missing executable, crashed worker) get `category: 'infra'`, are left out of scores and clusters, and have their own report section; `summary.json` gains `infra`. New optional fields `TestRecord.category` and `RunRecord.git.dirty` (M4-S08).
- Redaction: emails, JWTs, bearer/basic tokens, AWS key ids, secret-looking query parameters and URL credentials in error text are replaced with `[redacted:<kind>]` before anything is stored; `redact.patterns` adds custom rules. Best-effort.
- Append-only run history, cross-run flake scoring, failure clustering by normalized signature, single-file HTML report, `summary.json` for CI.

### Both packages
- Published from CI only, with npm provenance (`release.yml`); each tarball ships the repository's Apache-2.0 license notice (`LICENSE`) and a `repository` field (X-S07).
