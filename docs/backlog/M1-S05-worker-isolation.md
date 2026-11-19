---
id: M1-S05
title: workerIsolation — per-worker tenant/user with setup and cleanup hooks
module: 1
epic: isolation
status: in-progress
size: M
agent: fixture-author
blocked-by: []
prd: docs/prd/01-readiness.md
---

## Why

Browser contexts are isolated; backends are not. Parallel workers mutating the same
account or rows corrupt each other's state at random (PRD 01).

## Scope

A worker-scoped fixture `isolation` exposing `{ id, tag, prefix(name) }` where `id` is
`${workerIndex}-${runId}` and `prefix('order')` returns `pw-${id}-order`. Options:
`setup(isolation, request)` and `teardown(isolation, request)` run once per worker.

## Acceptance criteria

- [ ] Demo server gets `/api/items` with per-tenant storage keyed by an `X-Tenant` header
- [ ] `naive.spec.ts`: `test.fail()` with 2 workers writing to the same tenant and asserting counts — fails intermittently; mark with a deterministic seed so it fails every run
- [ ] `playnium.spec.ts`: same tests with `isolation.tag` as `X-Tenant`; pass with `--workers=4`
- [ ] `teardown` runs even when a test in the worker fails (verified by `/api/_stats`)
- [ ] `id` is stable within a run and unique across `--repeat-each`
- [ ] README: problem → example → options → limits (does not isolate shared external services; use mocks)
- [ ] `pnpm gate` green
