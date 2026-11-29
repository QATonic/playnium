# Playnium roadmap

Nine modules, shipped one at a time. Every item below is a **verified** pain point
(primary source: Playwright docs, a GitHub issue, or a practitioner report with data).
Hypotheses were removed before this list was written.

Status: ✅ merged to `main` (not yet on npm) · 🔨 in progress · ⏳ next · ⬜ later · ⚠️ merged with a known issue (story in `docs/plan.md`)

## Module 1 — Readiness & flake layer (`@playnium/fixtures`) 🔨

| pain point | fixture | status |
|---|---|---|
| auto-wait handles DOM readiness, not app state | `appIdle` | ⚠️ ignore patterns vs. in-flight requests (M1-S12) |
| SSR hydration dead-clicks | `gotoReady`, `safeClick` | ⚠️ safeClick double-click risk (M1-S11), gotoReady 10 s fallback (M1-S13) |
| `networkidle` never settles (SSE, polling, beacons) | `appIdle` | ✅ |
| strict-mode violations on duplicate/hidden elements | strict-mode explainer | ✅ |
| missing `await` footgun | ESLint preset + runtime detector | ⏳ |
| parallel workers corrupt shared backend state | per-worker isolation fixture | ✅ |
| auth tax: per-test login, rate limits, storageState expiry | auth-provider fixture: API login ✅; re-auth on 401, multi-role pool, TOTP ⏳ | 🔨 |

## Module 4 — Reporting & governance (`@playnium/reporter`) 🔨

| pain point | feature | status |
|---|---|---|
| default reporter has no history or flake categorization | history, flake score, clusters, HTML, redaction | ⚠️ flake score and clusters need M4-S08/M4-S03; CI history needs M4-S09 |
| sharded runs fragment reports | cross-shard history merge | ⏳ |
| test explosion from agents | execution-trace redundancy detector, CI budget | ⬜ |

## Module 2 — Visual regression ⬜
Cross-OS pixel breaks → normalized render service. Unreviewable baselines → PR app with side-by-side/slider.

## Module 3 — CI & infrastructure ⬜
Worker auto-tuner · provider-agnostic sharding + blob merge · minimal image builder · smart trace policy.

## Module 5 — Environment realities ⬜
Signed test-mode handshake for Cloudflare/Akamai/reCAPTCHA (own staging only; not a bypass) · project adapter for real-Safari/real-device grids · companion bindings for Python/Java.

## Module 6 — Standard CLI ⬜
`pw` wrapper that merges `--reporter` with config · codegen post-processor (role locators, POM mapping) · managed codegen profile for Chrome 136+ · `pw ci` shard/collect/merge.

## Module 7 — Agentic CLI ⬜
Fingerprint-based stable refs · session hygiene (`--fresh`, manifest, expiry) · `--browser-matrix` · hosted CLI endpoint for shell-less runtimes · batched command files · upstream PRs for the deprecated npm name, socket path overflow, and `attach --endpoint`.

## Module 8 — MCP proxy ⬜
Depth limits, interactive-only and diff-only snapshots, `find`/`search` tools · reachability filter (issue #39955: off-screen, occluded, inert) · per-session token budget with disk spill · auth broker · least-privilege tool allowlists · `pw doctor` for version drift · client compatibility shims · readiness scorecard.

## Module 9 — Agent guardrails ⬜
Heal-diff classifier (blocks assertion weakening and target changes without proof) · `test.fixme()` ledger · assertion-strength linter · repo-aware generator context (POM/fixture index) · PRD ingestion for the planner · multi-seed exploration · backend health-check to abort agent loops · snapshot cache and cost estimate · version-aware agent-definition manager · trace-linked debugging assistant.
