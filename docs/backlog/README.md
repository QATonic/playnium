# Backlog

One file per story. Frontmatter is machine-read by `scripts/backlog.mjs` and `/pick-story`.

```yaml
---
id: M1-S01            # module-story
title: authProvider — API login + storageState
module: 1
epic: auth
status: todo          # todo | in-progress | review | done | blocked
size: M               # S (≤2h) | M (≤1 day) | L (≤3 days) — larger → split
agent: fixture-author # fixture-author | reporter-dev | docs-writer | human
blocked-by: []        # story ids
prd: docs/prd/01-readiness.md
---
```

Body sections, always in this order: **Why** (one paragraph, cites the PRD), **Scope**,
**Acceptance criteria** (checkboxes an agent can verify by running something),
**Out of scope**, **Notes**.

Status moves in the same PR that does the work. `done` requires every acceptance box
checked and `pnpm gate` green. `scripts/backlog.mjs next` prints the first `todo` story
with no unfinished blockers, in plan order.
