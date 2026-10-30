# Playnium docs

This folder is the spec layer that lets AI agents build Playnium end to end. Agents read
these files; humans review them. Git is the source of truth — no external tracker.

| path | what it is | who reads it |
|---|---|---|
| `prd/` | one PRD per module: problem, users, scope, non-goals, metric, acceptance | every agent before touching a module |
| `backlog/` | one file per story, frontmatter = status/module/size/agent/blocked-by | `/pick-story`, `fixture-author`, `reporter-dev` |
| `plan.md` | sequencing, milestones, gates, agent ownership | humans, `/pick-story` for ordering |
| `testing.md` | test strategy: layers, eval harness contract, version matrix | `fixture-author`, `reporter-dev`, `cold-reviewer` |
| `security.md` | threat model, init-script rules, supply chain, what touches disk | `cold-reviewer` (blocking), everyone |
| `performance.md` | budgets as numbers, benchmarks that enforce them | `reporter-dev`, `fixture-author` |

Rules:
- A story is not done until its acceptance criteria are checked and `pnpm gate` is green.
- A PRD change is a human decision. Agents propose it in a PR; they do not edit PRDs silently.
- `scripts/backlog.mjs` validates frontmatter and prints the next unblocked story. CI runs it.
