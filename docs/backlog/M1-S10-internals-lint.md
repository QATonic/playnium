---
id: M1-S10
title: CI check — forbid Playwright-internal imports in packages/
module: 1
epic: hygiene
status: done
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

"Never patch internals" is the first non-negotiable in `CLAUDE.md`. Today only
`cold-reviewer` enforces it. A script makes it mechanical.

## Scope

`scripts/check-internals.mjs`: grep `packages/*/src` for `playwright-core/lib`,
`@playwright/test/lib`, and prototype assignment on `Page`/`Locator`/`BrowserContext`.
Exit 1 with file:line. Wire into `pnpm gate` and CI.

## Acceptance criteria

- [x] Script fails on a fixture file containing `import x from 'playwright-core/lib/...'` (verified 2026-10-30 with a temp file; exit 1 with file:line)
- [x] Script passes on the current tree (one WARN for `new Function`, allowed until X-S01)
- [x] `pnpm gate` = `typecheck && build && unit tests && check-internals && backlog validate && eval`
- [x] CI workflow runs `pnpm gate`

## Notes

Shipped alongside the docs layer (2026-10-30). The `new Function` rule is a warning until
X-S01 is `done`, then a hard failure — the script reads the story status itself.
