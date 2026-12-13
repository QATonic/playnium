---
id: M1-S06
title: ESLint preset — Playnium rules on top of eslint-plugin-playwright
module: 1
epic: hygiene
status: in-progress
size: S
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

A single missing `await` causes races or tests passing before assertions run.
`eslint-plugin-playwright` catches it, but teams don't enable it. We ship the config.

## Scope

New package `@playnium/eslint-config` (flat config) extending `playwright/recommended`
with: `missing-playwright-await` as error, `no-wait-for-timeout` as error,
`no-networkidle` as error, `no-nth-methods` as warn, `prefer-web-first-assertions` as error,
plus a custom rule `playnium/no-playwright-internals` banning `playwright-core/lib` and
`@playwright/test/lib` imports.

## Acceptance criteria

- [ ] `pnpm lint` runs the preset over `packages/` and `examples/` and passes
- [ ] Custom rule has fixture tests: one file that imports internals → error; one clean file → no error
- [ ] `peerDependencies`: `eslint >=9`, `eslint-plugin-playwright >=2`; no runtime deps
- [ ] README: install snippet, rule table with rationale per rule
- [ ] `pnpm gate` green
