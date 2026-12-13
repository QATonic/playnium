---
id: M1-S06
title: ESLint preset — Playnium rules on top of eslint-plugin-playwright
module: 1
epic: hygiene
status: review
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

- [x] `pnpm lint` runs the preset over `packages/` and `examples/` and passes
- [x] Custom rule has fixture tests: one file that imports internals → error; one clean file → no error
- [x] `peerDependencies`: `eslint >=9`, `eslint-plugin-playwright >=2`; no runtime deps
- [x] README: install snippet, rule table with rationale per rule
- [x] `pnpm gate` green
  (gate: eslint-config 10/0, lint 0 errors; eval 85 + frameworks 6; stress 255 + 18 passed)

## Notes

- Scope: the internals rule runs on every file; the preset on `examples/*/tests` and
  `packages/*/src` (5 `no-nth-methods` warnings, no errors). The packages' unit tests use `node:test`, where `expect-expect` and friends report
  every test (284 warnings on a first run). The flaky-demo eval specs turn off `prefer-web-first-assertions` and
  `prefer-to-have-count` in `eslint.config.mjs`: they assert a fixture's post-condition once,
  and a retrying assertion would let a no-op fixture pass.
- Found by the first run and fixed: four eval titles began with "test" (`valid-title`); the two
  naive `networkidle` cases carry an `eslint-disable-next-line` with the reason.
- Exports: `default` (the config) and `plugin` (the rule alone, for non-test code). `plugin`
  is beyond the story's text; flagged in the PR.
- No-op proof: with the rule's pattern matching nothing, 3 of 7 tests fail.
- Cold review: TypeScript forms (`import x = require`, `typeof import`), `module.require`,
  `import.meta.resolve`, `node_modules/` paths and template prefixes added with tests;
  `.claude/**` ignored (agent worktrees); the `/release` skill bumps all three packages.
- Tested with ESLint 10.17 and the plugin 2.12 only; ESLint 10 needs Node ^20.19, while the
  root `engines` says >=20 (CI runs 22 and 24).
- The release workflow packs and publishes the package with the other two (same version).
- `lint` is part of `pnpm gate`.
