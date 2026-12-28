# Implementation plan

**Last reviewed:** 2026-11-30 (CTO review, re-baseline) · **Owner:** CTO

## Where we are (2026-11-30)

- Merged: X-S01, X-S02, M4-S06, M1-S10, M1-S01, M1-S05 (PRs #2–#7). Statuses corrected to
  `done` on 2026-11-30; they had been merged as `review`, which kept M1-S02..S04 blocked and
  left the X-S01 `new Function` guard in warn-only mode.
- Milestones M-A, M-B, M-C (2026-11-06 → 11-27) were missed. M-A's gate "packages on npm as
  0.1.x" is unmet (both names 404). No partner installs yet.
- The CTO review found two P0s that block any partner install: the eval harness is flaky
  under load, and `safeClick` can double-submit or report success on a dead button. Details
  and evidence: [Review 2026-11-30](#review-2026-11-30) below.

Dates below are re-baselined. The old ones stay in git history. Slips move dates, never gates.

## Milestones

| milestone | date | gate | stories |
|---|---|---|---|
| **M-A′ Trustworthy core** | 2026-12-09 | eval 0 unexpected at `--repeat-each=10 --workers=8`; both P0s fixed; 0.1.x on npm with provenance | X-S04, M1-S11, M1-S12, M1-S15, M1-S16, X-S07 |
| **M-B′ First partner install** | 2026-12-18 | 1 partner has a baseline report **with CI history persisted across runs** | M1-S13, M1-S14, X-S05, M4-S08, M4-S09, M4-S03, M4-S10, M4-S04, M4-S05 |
| **M-C′ Auth complete, first signal** | 2027-01-15 | partner 10-worst-tests flake ↓ ≥50% (same-commit flips, M4-S08 formula) | M1-S02, M1-S03, M1-S04, M1-S08, M4-S01 |
| **M-D′ Module 1+4 done** | 2027-02-05 | 3 partners installed; `0.2.0` (released early, without M1-S18 to M1-S20) | X-S06, M1-S09, M1-S06, M1-S07, M4-S02, M4-S07, X-S03, and the 0.1.0 review fixes (M4-S11 to M4-S16, M1-S18 to M1-S20) |
| **M-E MCP proxy alpha** | 2027-03-05, and not before M-C′'s gate is met | E8.1–E8.3 with reachability eval ≥95% | Module 8 stories (to be written at M-D′) |
| **M-F Agent guardrails alpha** | 2027-04-05 | heal-diff classifier ≥95% recall on labeled set | Module 9 stories (to be written at M-E) |

Dates assume one human (CTO) directing agents ~4 h/day and one human (CEO) on partners;
the 2026-11-18 → 11-22 pace was five stories in four days. M-C′ spans the holidays.

**Change from the previous plan:** Modules 8 and 9 no longer start on a date alone. A
partner with a measured flake reduction on fixtures + reporter comes first; it is the proof
the MCP proxy and guardrails will be sold on.

## Story order (what `/pick-story` follows)

Priority = milestone, then this order. Blocked stories are skipped.

**M-A′ Trustworthy core**

1. X-S04 eval determinism — P0, our own suite must not flake
2. M1-S11 safeClick listener-aware retry — P0, double submit (blocked by X-S04)
3. M1-S12 appIdle ignore applies to in-flight requests
4. M1-S15 lazy instrumentation — no browser for API-only tests (API decision)
5. M1-S16 auth: no write-only session file — security
6. X-S07 supply chain + first publish — human (blocked by X-S04, M1-S11)

**M-B′ First partner install**

7. M1-S13 gotoReady: fingerprints not ids, warn on fallback
8. M1-S14 options merge (API decision)
9. X-S05 evals that prove the fixture (blocked by X-S04)
10. M4-S08 honest flake score
11. M4-S09 history schema + CI persistence
12. M4-S03 locator-aware signatures
13. M4-S10 keep `--repeat-each` repetitions apart (found while building X-S04)
14. M4-S04 attachment index — makes the explainer visible
15. M4-S05 GitHub summary — cheap, high-visibility

**M-C′ Auth complete**

16. M1-S02, M1-S03, M1-S04 auth completion
16b. M1-S17 expiry reload interrupts the test's next goto — CI red on `main` since #38
17. M1-S08 appIdle diagnostics
18. M4-S01 shard merge (try `playwright merge-reports` first)

**M-D′ Module 1+4 done**

19. X-S06 real React/Vue evals (blocked by X-S04, M1-S13)
20. X-S08 React detector during selective hydration (Suspense; blocked by X-S06)
21. M1-S09 Svelte/Angular fingerprints
21b. X-S09 real Angular SSR eval with a lazy route (blocked by M1-S09)
22. M1-S06, M1-S07 hygiene
22b. X-S10 redact timing guard flaked the gate — P0 (our own suite must not flake)
22c. X-S11 signature timing guard: same wall-clock limit (found in X-S10 review)
23. M4-S02, M4-S07, X-S03

**M-D′ Fixes from the review of 0.1.0** (M4-S11 to M4-S16 ship in `0.2.0`, M1-S18 to M1-S20 after it; findings in [Review 2026-12-28](#review-2026-12-28))

24. M4-S11 quarantine never excuses an infrastructure failure — P0, false green (CI behavior decision)
25. M4-S12 quarantine never excuses a failed shared hook — P0, false green (blocked by M4-S11)
26. M4-S13 one run decision in every output (API decision; blocked by M4-S11, M4-S12)
27. M4-S14 no pass rate for an empty run (API decision; blocked by M4-S13)
28. M4-S15 the current run is the one that just ran
29. M4-S16 cluster identity in `summary.json` (API decision; blocked by M4-S15)
29b. M4-S17 one test id on Windows, macOS and Linux (found checking 0.2.0; id format decision)
30. M1-S18 lint: missing await on actions, and the README claim (API decision)
31. M1-S19 safeClick says where the handler was found (API decision)
32. M1-S20 gotoReady can refuse to fall back (API decision)

### Done

X-S01, X-S02, M4-S06, M1-S10, M1-S01, M1-S05

## Review 2026-11-30

Every finding from the CTO review, with its evidence on `origin/main` (c594459) and the story
that fixes it. Probes are throwaway specs run against the demo server; they are reproduced
as evals inside each story.

| # | sev | finding | evidence | story |
|---|---|---|---|---|
| 1 | P0 | Eval harness flaky: hydration scenario uses a parse-time 1500 ms timer | 15/15 green at 1 worker, 3/15 red at 8 workers; gate red on a dev machine | X-S04 |
| 2 | P0 | `safeClick` re-clicks handled controls whose effect is delayed → double submit | probe: 2 orders from one Pay click | M1-S11 |
| 3 | P0 | `safeClick` reports success on a dead button when anything else mutates | probe: `{attempts:1, reaction:"mutation"}` | M1-S11 |
| 4 | P1 | `appIdle` ignore patterns miss requests opened before the first call | probe: TimeoutError after 4 s | M1-S12 |
| 5 | P1 | `gotoReady` waits 10 s on non-framework `#app`/`#root` pages | probe: 10,089 ms, silent fallback | M1-S13 |
| 6 | P1 | File-level `test.use({ playnium })` drops config settings (auth, ignore) | probe: effective option `{"explainStrictMode":false}` | M1-S14 |
| 7 | P1 | Every test launches a browser, API-only ones too | probe: API-only test fails on a missing browser | M1-S15 |
| 8 | P1 | Flake score counts regressions, edits and infra failures | "22 flaky in history" after one broken-env run | M4-S08 |
| 9 | P1 | Clusters keyed on the first line only → over-clustering | code + Playwright error format | M4-S03 |
| 10 | P1 | CI keeps no history between runs; no schema version | `ci.yml`, `types.ts` | M4-S09 |
| 11 | P2 | Explainer eval asserts nothing; some evals pass with a no-op fixture | `playnium.spec.ts:25-53` | X-S05 |
| 12 | P2 | React/Vue detectors have no eval | demo is vanilla only | X-S06 |
| 13 | P2 | Live cookies written to a file nothing reads | `auth.ts` | M1-S16 |
| 14 | P2 | `pnpm audit`, SHA-pinned actions, provenance promised but absent; not on npm | `ci.yml`, npm 404 | X-S07 |
| 15 | P2 | Perf budgets claimed "enforced" but `pnpm bench` does not exist | `package.json` | X-S03 (docs corrected now) |
| 16 | P2 | Shard merge planned as a custom command; Playwright's `merge-reports` may cover it | — | M4-S01 (rescoped) |
| 17 | process | Stories merged as `review`; local checkouts drifted 5 PRs behind `origin/main` | `backlog list`, `git log` | fixed 2026-11-30; protocol step 6 tightened |

Housekeeping for a human (not stories): delete merged `story/*` branches locally and on the
remote; `git worktree prune` (a stale worktree points at `E:/playnium`).

## Review 2026-12-28

An external review of the published 0.1.0 packages (Linux, Playwright 1.66). "Reproduced" means
rerun here with the npm packages on Windows, Playwright 1.63.

| ticket | sev | finding | checked here | story |
|---|---|---|---|---|
| R01 | P0 | A quarantined test excuses a browser that never launched: exit 0 | reproduced | M4-S11 |
| R02 | P0 | A quarantined last test excuses a failed `afterAll`: exit 0 | reproduced; was a documented limit | M4-S12 |
| R05 | P1 | A run failed by `unawaited: 'error'` says "No failures." | confirmed in code, not rerun | M4-S13 |
| R03 | P1 | A web server that never starts shows a 100% pass rate | reproduced; was a documented limit | M4-S14 |
| R04 | P1 | Replaying run A after B shows B's cluster | reproduced | M4-S15 |
| R06 | P2 | Clusters in `summary.json` cannot be told apart | confirmed in code; was a documented limit | M4-S16 |
| L01 | P2 | The preset misses unawaited actions, and its README says otherwise | reproduced | M1-S18 |
| F01 | P1 | A `document` listener makes a lost click read as `handled` | not rerun; documented limit | M1-S19 |
| F02 | P1 | `gotoReady` falls back before a late hydration | not rerun; documented limit | M1-S20 |

M4-S11 and M4-S12 are fixed in 0.2.0. Suites still on 0.1.0 that gate CI should set `quarantine: { gate: false }`.

## Agent ownership

| agent | owns | never touches |
|---|---|---|
| `fixture-author` | `packages/fixtures`, demo scenarios for fixtures, M1 and X-S01/S02/S04/S05/S06 stories | reporter src, PRDs |
| `reporter-dev` | `packages/reporter`, M4 and X-S03 stories, bench harness | fixtures src, PRDs |
| `docs-writer` | READMEs, CHANGELOG, `docs/*.md` prose fixes | any `src/`, backlog status |
| `cold-reviewer` | review of every PR before merge | writing code |
| human (CTO) | PRDs, API surface (every "Decision needed" section), milestone gates, merges, X-S07 | — |
| human (CEO) | partner conversations, `docs/partners/` | code |

## Session protocol (stories in batches, one PR per batch)

Since 2026-12-13 (human decision) several stories share one `batch/<…>` branch and one PR,
by default the rest of a milestone. Steps 1–5 run per story on that branch; the PR opens
when the batch ends, or earlier when a story needs a human decision.

1. Pull first: `git fetch && git switch main && git merge --ff-only origin/main`. Then
   `/pick-story` → reads backlog, picks the next unblocked story, prints it, sets
   `status: in-progress` in a branch `story/<id>`.
2. Agent reads the PRD, the story, `testing.md`, `security.md`; plans in plan mode; human approves. A story with a **Decision needed** section does not start implementing until the human has picked an option in the plan.
3. Implement to acceptance criteria; tick boxes in the story file as each is verified.
4. `pnpm gate` green → set `status: review`. At the end of the batch, open one PR whose
   description has each story's Why, ticked criteria, gate output and bench table.
5. `cold-reviewer` runs on the PR. BLOCK items go back to step 3.
6. After approval and before merging, the last commit sets every story in the batch to
   `status: done`. **Never merge a PR whose story files still say `review`:** blocked stories stay blocked and
   `check-internals` keeps `allowUntil` guards in warn mode.

A story that cannot be finished in one session is split: the agent writes the follow-up
story file and links it in `blocked-by`, never leaves an unfinished story `in-progress`.

## Risks and responses

| risk | signal | response |
|---|---|---|
| Our own eval flakes | any unexpected outcome in `eval:stress` | P0: stop feature work, fix the scenario (X-S04 rule) |
| A fixture causes a side effect the user did not ask for | double submit, extra request | P0; fixtures fail safe (no action) over fail open (repeat action) |
| Playwright ships `appIdle`-like API | release notes | adopt it under our API, keep the explainer and reporter as the wedge |
| Partner app defeats hydration detection | `playnium:gotoReady` annotations in partner reports (M1-S13) | that partner gets `readySignal`; we add a detector story |
| Agents drift from PRD | `cold-reviewer` FLAGs API drift | PRD change goes through a human PR; the story is paused |
| Two humans, nine modules | milestone slips twice (it has, once) | cut scope at the module level, never at the quality gate; Modules 8/9 wait for partner proof |
