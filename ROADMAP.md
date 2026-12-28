# Playnium roadmap

Nine modules, shipped one at a time. Every item below is a **verified** pain point
(primary source: Playwright docs, a GitHub issue, or a practitioner report with data).
Hypotheses were removed before this list was written.

Status: ✅ merged to `main` · 🔨 in progress · ⏳ has a backlog story, not started · ⬜ later, no story yet · ⚠️ merged with a known issue (story in `docs/plan.md`)

## Packages at a glance

Listed in delivery order (`docs/prd/00-product.md`). Module numbers are the PRD numbers.
Only the first two exist as code, plus `@playnium/eslint-config` (part of module 1); the rest
are names from their PRDs.

| order | module | package | status |
|---|---|---|---|
| 1 | 1 — Readiness & flake layer | `@playnium/fixtures` | 🔨 |
| 2 | 4 — Reporting & governance | `@playnium/reporter` | 🔨 |
| 3 | 8 — MCP proxy | `@playnium/mcp-proxy` | ⬜ starts after a partner shows a measured flake reduction on 1 + 4 |
| 4 | 9 — Agent guardrails | `@playnium/agents` | ⬜ |
| 5 | 6 — Standard CLI | `@playnium/cli` (binary `pw`) | ⬜ |
| 6 | 7 — Agentic CLI | `@playnium/agent-cli` | ⬜ |
| 7 | 3 — CI & infrastructure | `@playnium/ci` | ⬜ |
| 8 | 2 — Visual regression | `@playnium/visual` | ⬜ |
| 9 | 5 — Environment realities | `@playnium/env`, `playnium-py`, `playnium-java` | ⬜ |

## Module 1 — Readiness & flake layer (`@playnium/fixtures`) 🔨

| pain point | fixture | status |
|---|---|---|
| auto-wait handles DOM readiness, not app state | `appIdle` (ignore patterns cover requests already in flight) | ✅ |
| SSR hydration dead-clicks | `gotoReady` (framework fingerprints, no wait on plain pages), `safeClick` (waits for a handler, clicks once) | ✅ (checked on real React, Vue and Angular SSR) |
| `networkidle` never settles (SSE, polling, beacons) | `appIdle` | ✅ (timeouts name open EventSource/WebSocket streams) |
| strict-mode violations on duplicate/hidden elements | strict-mode explainer | ✅ |
| parallel workers corrupt shared backend state | per-worker isolation fixture | ✅ |
| every test launches a browser, API-only ones too | lazy instrumentation | ✅ |
| auth tax: per-test login, rate limits, storageState expiry | auth-provider fixture: API login, session in memory only, re-auth on expiry, TOTP for 2FA, multi-role pool with `authAs` ✅ | 🔨 |
| hydration detection beyond React/Vue | Angular fingerprint (M1-S09); SvelteKit exposes no hydrated signal: `readySignal` | ✅ |
| missing `await` footgun | ESLint preset (M1-S06) + unawaited assertions in the reporter (M1-S07) | ⚠️ the preset misses page and locator actions (M1-S18) |

## Module 4 — Reporting & governance (`@playnium/reporter`) 🔨

| pain point | feature | status |
|---|---|---|
| default reporter has no history or flake categorization | history with schema version, kept between CI runs; flake score (same-code flips, infra failures set aside); failure clusters by error and locator; HTML report and `summary.json`; redaction | ✅ |
| `--repeat-each` repetitions overwrite each other | one record per repetition | ✅ |
| traces and Playnium attachments are hard to find | attachment index: links per failed test, Playnium markdown inline | ✅ |
| results are not visible in the CI run page | GitHub Actions job summary | ✅ |
| sharded runs fragment reports | cross-shard history merge (Playwright's `merge-reports` + `PLAYNIUM_RUN_ID`) | ✅ M4-S01 |
| known-flaky tests block the gate | quarantine | ⚠️ M4-S02; can pass a run whose browser or shared cleanup failed (M4-S11, M4-S12) |
| history grows without bound | pruning and size cap | ✅ M4-S07 |
| performance budgets checked by hand | benchmark harness that enforces `docs/performance.md` | ✅ X-S03 |
| test explosion from agents | execution-trace redundancy detector, CI budget | ⬜ |

## Module 8 — MCP proxy (`@playnium/mcp-proxy`) ⬜
Depth limits, interactive-only and diff-only snapshots, `find`/`search` tools · reachability filter (issue #39955: off-screen, occluded, inert) · per-session token budget with disk spill · auth broker · least-privilege tool allowlists · `pw doctor` for version drift · client compatibility shims · readiness scorecard.

## Module 9 — Agent guardrails (`@playnium/agents`) ⬜
Heal-diff classifier (blocks assertion weakening and target changes without proof) · `test.fixme()` ledger · assertion-strength linter · repo-aware generator context (POM/fixture index) · PRD ingestion for the planner · multi-seed exploration · backend health-check to abort agent loops · snapshot cache and cost estimate · version-aware agent-definition manager · trace-linked debugging assistant.

## Module 6 — Standard CLI (`@playnium/cli`, binary `pw`) ⬜
`pw test` merges `--reporter` with config · `pw codegen --refactor` (role locators, POM mapping) · managed codegen profile for Chrome 136+ · `pw ci` shard/collect/merge.

## Module 7 — Agentic CLI (`@playnium/agent-cli`) ⬜
Fingerprint-based stable refs · session hygiene (`--fresh`, manifest, expiry) · `--browser-matrix` · hosted CLI endpoint for shell-less runtimes · batched command files · upstream PRs for the deprecated npm name, socket path overflow, and `attach --endpoint`.

## Module 3 — CI & infrastructure (`@playnium/ci`) ⬜
Worker auto-tuner · provider-agnostic sharding + blob merge · minimal image builder · smart trace policy.

## Module 2 — Visual regression (`@playnium/visual`) ⬜
Cross-OS pixel breaks → normalized render service. Unreviewable baselines → PR app with side-by-side/slider.

## Module 5 — Environment realities (`@playnium/env`, `playnium-py`, `playnium-java`) ⬜
Signed test-mode handshake for Cloudflare/Akamai/reCAPTCHA (own staging only; not a bypass) · project adapter for real-Safari/real-device grids · companion bindings for Python/Java.
