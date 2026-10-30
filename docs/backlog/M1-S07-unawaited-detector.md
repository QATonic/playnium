---
id: M1-S07
title: Runtime unawaited-promise detector
module: 1
epic: hygiene
status: todo
size: M
agent: fixture-author
blocked-by: [M1-S06]
prd: docs/prd/01-readiness.md
---

## Why

Lint misses helpers and dynamic calls. A test that ends with a Playwright promise still
pending passed before its assertion ran.

## Scope

An `auto` fixture that wraps the `page` and `expect` entry points' promise-returning
methods, tracks created promises, and at test end attaches a warning listing any still
pending (with the call site from `new Error().stack`). Warn by default; `strict: true`
fails the test.

## Acceptance criteria

- [ ] `playnium.spec.ts`: a test that deliberately omits `await` on `expect(...).toBeVisible()` receives attachment `playnium-unawaited.md` naming the line
- [ ] With `strict: true` that test fails; with default it passes with the attachment
- [ ] Overhead ≤ 0.1 ms per wrapped call (see `performance.md` benchmark)
- [ ] Does not wrap when `page` is already proxied by another library (detect and skip with one log line)
- [ ] README Limits: cannot see promises created in `page.evaluate` or in non-Playwright helpers
- [ ] `pnpm gate` green
