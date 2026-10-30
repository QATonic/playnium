# PRD 09 — Agent guardrails (epic level, pulled forward to 4th)

**Status:** draft · **Order:** 4th · **Package:** `@playnium/agents`

## Problem (verified)

Playwright's Healer optimizes for green: it broadens locators, rewrites assertions, or
repoints at a different element — including when the failure was a real bug (Currents
documents the case). It marks unfixable tests `test.fixme()`, so CI goes green with
coverage silently removed. The Generator asserts what it can observe (URL, heading), not
the data that matters, and follows POM only when told. `init-agents` has shipped malformed
YAML (#39147). Planner exploration is bounded by one seed. Token cost is high
(~80–120K per planner run). Test explosion has no governance.

## Epics

| epic | outcome |
|---|---|
| E9.1 Heal-diff classifier | blocks assertion removal, locator broadening, or target change unless the new target is provably the same element (testid, text, position); emits a risk score; opens a PR, never commits |
| E9.2 Fixme ledger | every healer skip becomes a tracked item with coverage impact in the Module 4 report |
| E9.3 Assertion-strength linter | flags tests whose only assertions are URL/title/visibility; prompts for a data-level check |
| E9.4 Repo-aware generator context | auto-indexes page objects, fixtures, conventions into the agent definition |
| E9.5 Planner inputs | PRD / acceptance-criteria ingestion; multi-seed exploration |
| E9.6 Loop safety | backend health check aborts agent loops on 5xx; snapshot cache; cost estimate before a run |
| E9.7 Definition manager | version-aware regenerate/lint/diff of `.agent.md` files per Playwright release |
| E9.8 Trace-linked debugging | root-cause statements must cite a trace step, network entry, or console line; everything else is labeled a guess |

## Non-goals

Our own planner/generator/healer. We wrap Playwright's.

## Gate to start

Module 8 proxy shipped (guardrails intercept the same tool stream). E9.1 ships with an eval
set of ≥ 30 real heal diffs labeled safe/unsafe by a human; target ≥ 95% recall on unsafe.
