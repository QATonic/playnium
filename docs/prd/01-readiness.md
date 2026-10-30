# PRD 01 — Readiness & flake layer (`@playnium/fixtures`)

**Status:** approved · **Owner:** CTO · **Agent:** `fixture-author` · **Last reviewed:** 2026-10-30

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
| `appIdle` — app-level pending work settles | shipped | — |
| `gotoReady` — hydration-aware navigation | shipped | — |
| `safeClick` — dead-click guard | shipped | — |
| strict-mode explainer | shipped | — |
| `authProvider` — API login, multi-role pool, re-auth on 401, TOTP | planned | M1-S01..S04 |
| `workerIsolation` — per-worker tenant/user, cleanup hooks | planned | M1-S05 |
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

- Should `safeClick` be the default `click` via a `page` override, or stay opt-in? (Decision: opt-in until two partners ask otherwise.)
- `authProvider`: storage-state files on disk vs in-memory per worker? (Leaning disk under `.playnium/auth/`, gitignored, 0600.)
