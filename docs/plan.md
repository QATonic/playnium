# Implementation plan

**Last reviewed:** 2026-10-30 · **Owner:** CTO

## Milestones

| milestone | date | gate | stories |
|---|---|---|---|
| **M-A Partner-safe** | 2026-11-06 | security stories done; packages on npm as 0.1.x | X-S01, X-S02, M4-S06, M1-S10 |
| **M-B First partner install** | 2026-11-13 | 1 partner has a baseline report | M1-S01, M1-S05, M4-S04, M4-S05 |
| **M-C Auth complete** | 2026-11-27 | partner 10-worst-tests flake ↓ ≥50% | M1-S02, M1-S03, M1-S04, M1-S08, M4-S01 |
| **M-D Module 1+4 done** | 2026-12-11 | 3 partners installed; `0.2.0` | M1-S06, M1-S07, M1-S09, M4-S02, M4-S03, M4-S07, X-S03 |
| **M-E MCP proxy alpha** | 2027-01-15 | E8.1–E8.3 with reachability eval ≥95% | Module 8 stories (to be written at M-D) |
| **M-F Agent guardrails alpha** | 2027-02-15 | heal-diff classifier ≥95% recall on labeled set | Module 9 stories (to be written at M-E) |

Dates assume one human (CTO) directing agents ~4 h/day and one human (CEO) on partners.
Slips move dates, never gates.

## Story order (what `/pick-story` follows)

Priority = milestone, then size S before M, then id. Blocked stories are skipped.

1. X-S01 strict-explainer without `new Function` — security, blocks partner install
2. X-S02 init-script hardening — security
3. M4-S06 redaction — security, blocks receiving partner data
4. M1-S10 internals lint + `pnpm gate` — makes the rest mechanical
5. M1-S01 auth API login — the first thing partners ask for
6. M1-S05 worker isolation
7. M4-S04 attachment index — makes the explainer visible
8. M4-S05 GitHub summary — cheap, high-visibility
9. M1-S02, M1-S03, M1-S04 auth completion
10. M1-S08 appIdle diagnostics
11. M4-S01 shard merge
12. M1-S06, M1-S07 hygiene
13. M1-S09 frameworks
14. M4-S02, M4-S03, M4-S07, X-S03

## Agent ownership

| agent | owns | never touches |
|---|---|---|
| `fixture-author` | `packages/fixtures`, demo scenarios for fixtures, M1 and X-S01/X-S02 stories | reporter src, PRDs |
| `reporter-dev` | `packages/reporter`, M4 and X-S03 stories, bench harness | fixtures src, PRDs |
| `docs-writer` | READMEs, CHANGELOG, `docs/*.md` prose fixes | any `src/`, backlog status |
| `cold-reviewer` | review of every PR before merge | writing code |
| human (CTO) | PRDs, API surface, milestone gates, merges | — |
| human (CEO) | partner conversations, `docs/partners/` | code |

## Session protocol (one Claude Code session = one story)

1. `/pick-story` → reads backlog, picks the next unblocked story, prints it, sets `status: in-progress` in a branch `story/<id>`.
2. Agent reads the PRD, the story, `testing.md`, `security.md`; plans in plan mode; human approves.
3. Implement to acceptance criteria; tick boxes in the story file as each is verified.
4. `pnpm gate` green → set `status: review` → open PR with the story body as description.
5. `cold-reviewer` runs on the PR. BLOCK items go back to step 3.
6. Human merges. Story `status: done` is in the same PR.

A story that cannot be finished in one session is split: the agent writes the follow-up
story file and links it in `blocked-by`, never leaves an unfinished story `in-progress`.

## Risks and responses

| risk | signal | response |
|---|---|---|
| Playwright ships `appIdle`-like API | release notes | adopt it under our API, keep the explainer and reporter as the wedge |
| Partner app defeats hydration detection | `gotoReady` returns `appIdle:after-hydration-timeout` often | that partner gets `readySignal`; we add a detector story |
| Agents drift from PRD | `cold-reviewer` FLAGs API drift | PRD change goes through a human PR; the story is paused |
| Two humans, nine modules | milestone slips twice | cut scope at the module level, never at the quality gate |
