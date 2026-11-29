# PRD 00 — Playnium (product level)

**Status:** approved · **Owner:** CTO · **Last reviewed:** 2026-10-30

## Problem

Playwright is the best browser automation framework available, and teams still lose days
to the work around it: async-state flakiness, SSR hydration, authentication overhead, CI
scaling, a reporter that forgets after one run, and AI agents that burn tokens or heal
tests into silence. Each pain point in `ROADMAP.md` was verified against a primary source
(Playwright docs, a GitHub issue, or a practitioner report with data) before we wrote code.

## Users

| persona | owns | feels | buys |
|---|---|---|---|
| QA lead / SDET | the suite | triage hours, flake rate | the reporter and fixtures |
| Platform / DevEx engineer | CI | red pipelines, runner cost | CI module, reporter |
| Engineering manager | the budget | release delay, agent token bills | the dashboard, agent guardrails |
| AI-tooling owner | agent workflows | MCP token burn, healer trust | MCP proxy, agent guardrails |

## Product principles

1. **Improve, never replace.** Thin extensions on public Playwright APIs. No fork, no patching internals, no competing runner.
2. **Every fixture proves itself.** A reproduction that fails on plain Playwright and passes with Playnium, enforced in CI.
3. **Honest limits.** Every README has a Limits section. We say what does not work.
4. **Install in five minutes.** `npm i -D`, one config line, one import swap.
5. **Open core.** Fixtures, reporter, CLI wrapper, MCP proxy: Apache-2.0. Hosted dashboard, team features, and agent governance: paid.

## Success metrics

| metric | target by | measure |
|---|---|---|
| Design partners installed on a real suite | 3 by 2027-02-05 (was 2026-11-30: missed, 0 installed; re-baselined in `docs/plan.md` M-D′) | partner `summary.json` received |
| Flake-rate reduction on partner suites | ≥50% on the 10 worst tests within 14 days | reporter history before/after |
| Time to first value | <10 min from `npm i` to a rendered report | partner onboarding timing |
| Weekly active repos (opt-in telemetry, later) | 50 by 2027-01-31 | reporter opt-in ping |

## Non-goals (product level)

- A test runner, recorder, or locator engine of our own.
- Real-device or native-mobile execution (we route to providers; we do not host devices).
- Bot-detection bypass. We help teams allowlist their own test traffic; we do not evade third-party protection.
- A general-purpose test management suite.

## Module map

| # | module | PRD | status |
|---|---|---|---|
| 1 | Readiness & flake layer | `01-readiness.md` | in progress |
| 4 | Reporting & governance | `04-reporting.md` | in progress |
| 2 | Visual regression | `02-visual.md` | epic only |
| 3 | CI & infrastructure | `03-ci.md` | epic only |
| 5 | Environment realities | `05-environment.md` | epic only |
| 6 | Standard CLI | `06-cli.md` | epic only |
| 7 | Agentic CLI | `07-agentic-cli.md` | epic only |
| 8 | MCP proxy | `08-mcp.md` | epic only |
| 9 | Agent guardrails | `09-agents.md` | epic only |

Order of delivery: 1 → 4 → 8 → 9 → 6 → 7 → 3 → 2 → 5. As of the 2026-11-30 review,
Module 8 starts only after a partner shows a measured flake reduction on Modules 1 + 4
(`docs/plan.md`, M-C′); the order is unchanged, the trigger is no longer a date. Modules 8 and 9 are pulled forward
because they are the most differentiated and nothing else in the ecosystem does them.
