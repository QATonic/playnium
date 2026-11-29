# PRD 01 — Readiness & flake layer (`@playnium/fixtures`)

**Status:** approved · **Owner:** CTO · **Agent:** `fixture-author` · **Last reviewed:** 2026-11-30 (CTO review: scope rows and open questions)

## Problem

Playwright's auto-waiting checks that an element is attached, visible, stable, enabled, and
receives events. It cannot know whether the application is *ready*: whether listeners are
attached after SSR, whether the app's own requests are done, whether a locator's duplicate
is a hidden drawer. Teams paper over this with `waitForTimeout`, `networkidle`, and
`.first()`, which trade one flake for another.

Verified sources: Playwright docs "Navigations → Hydration"; Octomind and Axelerant hydration
case studies; Slack (57%→<4%) and GitHub (18×) stability data; PayloadCMS and OpenMetadata
strict-mode incidents; `networkidle` + SSE/polling reports.

## Users

QA leads and SDETs who own a suite with ≥200 tests and can name their 10 flakiest tests.

## Scope

| capability | status | story |
|---|---|---|
| `appIdle` — app-level pending work settles | merged; fix planned (ignore vs. in-flight requests) | M1-S12 |
| `gotoReady` — hydration-aware navigation | merged; fix planned (fingerprints not ids, no silent 10 s fallback) | M1-S13 |
| `safeClick` — dead-click guard | merged; **redesign planned** (retry only provably unhandled clicks; never repeat a possibly effective click) | M1-S11 |
| strict-mode explainer | merged; output not yet eval-checked | X-S05 |
| `authProvider` — API login | merged | M1-S01 |
| `authProvider` — no write-only session file | planned | M1-S16 |
| `authProvider` — re-auth on 401, multi-role pool, TOTP | planned | M1-S02..S04 |
| `workerIsolation` — per-worker tenant/user, cleanup hooks | merged | M1-S05 |
| Options survive a file-level `test.use({ playnium })` | planned (API decision) | M1-S14 |
| Instrumentation only for tests that use a page | planned (API decision) | M1-S15 |
| Real React/Vue hydration evals | planned | X-S06 |
| ESLint preset + runtime unawaited-promise detector | planned | M1-S06, S07 |
| `appIdle`: `EventSource`/`WebSocket` awareness (count, never wait) | planned | M1-S08 |
| `gotoReady`: Svelte/SvelteKit and Angular fingerprints | planned | M1-S09 |
| Python/Java companion bindings for `appIdle` and `gotoReady` | later | Module 5 |

## Non-goals

- Replacing Playwright's actionability checks. We run after them, never instead.
- Framework-specific hooks that require app code changes beyond one data attribute.
- Any `waitForTimeout` fallback, ever.
- Locator auto-healing. We explain ambiguity; we do not pick an element for the user.

## Acceptance criteria (module level)

- [ ] Every fixture has a red-to-green scenario in `examples/flaky-demo` and `pnpm eval` passes.
- [ ] Zero runtime dependencies; peer range `@playwright/test >=1.50`.
- [ ] No import from `playwright-core/lib` or `@playwright/test/lib` (enforced by `cold-reviewer` and a lint rule, M1-S10).
- [ ] Init-script overhead ≤ 2 ms per page load on the demo app (see `performance.md`).
- [ ] Every exported option has a default and is settable via `test.use({ playnium })`.
- [ ] README Limits section lists every known false-positive/false-negative mode.

## Success metric

≥50% reduction in retries-to-pass on a partner's 10 worst tests within 14 days of adopting
`gotoReady` + `safeClick` + `appIdle`, measured by `@playnium/reporter` history.

## Open questions

- **safeClick semantics (M1-S11, decide before implementation):** add `reaction: 'handled'`
  (a handler existed, nothing observable, not retried), or keep the union and fold it into
  `'none'`? Recommendation: add `'handled'`. Principle adopted in `docs/security.md` D-6:
  a fixture never repeats an action that may already have taken effect.
- **Options shape (M1-S14):** deep-merge the config-level `playnium` with file-level
  overrides (non-breaking), or split into per-feature options before the first publish?
  Recommendation: deep merge.
- **`_playniumAuto` (M1-S15):** remove it from the exported `PlayniumFixtures` type before
  the first publish? Recommendation: yes.

- Should `safeClick` be the default `click` via a `page` override, or stay opt-in? (Decision: opt-in until two partners ask otherwise.)
- `authProvider`: storage-state files on disk vs in-memory per worker? (Leaning disk under `.playnium/auth/`, gitignored, 0600.)
