---
name: pick-story
description: Pick the next unblocked backlog story, branch, implement it to its acceptance criteria, run the gate, and open a PR. Use to start any coding session on Playnium.
---

# /pick-story [story-id]

The loop that makes the repo self-driving. Stories are batched (human decision, 2026-12-13):
run steps 1–4 for each story on one `batch/<…>` branch, by default the rest of a milestone,
and step 5 once for the batch. Stop the batch early when a story needs a human decision.

## 1. Pick

- No argument: `node scripts/backlog.mjs next` → the story id, size, agent, path.
- With an id: use that story; refuse if its `blocked-by` are not all `done`.
- Print the story file in full and stop for one human confirmation (plan mode is fine).

## 2. Prepare

- Sync first: `git fetch && git switch main && git merge --ff-only origin/main`. Never branch
  from a stale `main`.
- `git checkout -b batch/<first-id>-…` from `main` for the first story of a batch; later
  stories of the batch continue on that branch.
- `node scripts/backlog.mjs set <id> in-progress`; commit that alone: `chore(backlog): start <id>`.
- Read, in order: the story's `prd`, `docs/testing.md`, `docs/security.md`, and
  `docs/performance.md` if the story touches a hot path listed there.
- Adopt the story's `agent` role (`.claude/agents/<agent>.md`) for the implementation.
- If the story has a **Decision needed** section, present the options in plan mode and wait
  for the human's pick. Record the pick in the story's Notes before implementing.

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
Must be green. `gate` = typecheck + build + unit tests + check-internals + backlog validate + eval.
Then run `pnpm eval:stress` (the eval at `--repeat-each=3 --workers=8`) and paste the
result in the PR. A gate that is green only at low parallelism is not green.
If a story cannot reach green in this session, split it (step 3) and leave this story
`in-progress` only if the split story is linked in `blocked-by`; otherwise revert to `todo`.

## 5. Hand off

- `node scripts/backlog.mjs set <id> review`; commit.
- Run `cold-reviewer` on each story's diff as the story finishes. Fix BLOCKs in this branch.
- At the end of the batch, open one PR titled with the story ids; body = per story: Why,
  ticked criteria, `pnpm gate` output, bench table if applicable, FLAGs from its review.
- After the human approves, set every story in the batch to `done` in a last commit on the
  branch (`chore(backlog): <ids> done`), then stop. The human merges. Never leave a merged
  story at `review`: blocked stories stay blocked and `allowUntil` guards stay in warn mode.

## Never

- Edit a PRD. Propose it in the PR description.
- Change an exported API name without it being in the story's Scope.
- Mark a criterion ticked that you did not run.
