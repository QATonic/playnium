---
name: pick-story
description: Pick the next unblocked backlog story, branch, implement it to its acceptance criteria, run the gate, and open a PR. Use to start any coding session on Playnium.
---

# /pick-story [story-id]

One session = one story. This skill is the loop that makes the repo self-driving.

## 1. Pick

- No argument: `node scripts/backlog.mjs next` → the story id, size, agent, path.
- With an id: use that story; refuse if its `blocked-by` are not all `done`.
- Print the story file in full and stop for one human confirmation (plan mode is fine).

## 2. Prepare

- `git checkout -b story/<id>` from `main`.
- `node scripts/backlog.mjs set <id> in-progress`; commit that alone: `chore(backlog): start <id>`.
- Read, in order: the story's `prd`, `docs/testing.md`, `docs/security.md`, and
  `docs/performance.md` if the story touches a hot path listed there.
- Adopt the story's `agent` role (`.claude/agents/<agent>.md`) for the implementation.

## 3. Implement

- Work the **Acceptance criteria** top to bottom. Each box is verified by running
  something — a test, a grep, `pnpm eval` — before it is ticked in the story file.
- Red first: for a fixture story, add the `naive.spec.ts` failing case before the fixture.
- Commit per criterion or per coherent step; messages `feat(<pkg>): …`, `test(demo): …`.
- Out-of-scope discoveries become a new story file (`docs/backlog/<id>-….md`, status `todo`)
  and a line in `docs/plan.md` Story order — never silent scope creep.

## 4. Gate

```
pnpm gate
```
Must be green. `gate` = typecheck + build + check-internals + backlog validate + eval.
If a story cannot reach green in this session, split it (step 3) and leave this story
`in-progress` only if the split story is linked in `blocked-by`; otherwise revert to `todo`.

## 5. Hand off

- `node scripts/backlog.mjs set <id> review`; commit.
- Open a PR titled `<id>: <title>`; body = the story's Why + the ticked criteria + the
  `pnpm gate` output + bench table if applicable.
- Run `cold-reviewer` on the diff. Fix BLOCKs in this branch. Report FLAGs in the PR.
- Stop. A human merges and sets `done`.

## Never

- Edit a PRD. Propose it in the PR description.
- Change an exported API name without it being in the story's Scope.
- Mark a criterion ticked that you did not run.
