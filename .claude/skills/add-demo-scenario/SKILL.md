---
name: add-demo-scenario
description: Add a new deliberately flaky pattern to examples/flaky-demo (server route + page + naive failing test). Use when a pain point has no reproduction yet.
---

# /add-demo-scenario "<pattern>"

The demo app is the eval harness. Every pattern must be deterministic enough to fail
reliably with plain Playwright.

1. Add a route or page section in `examples/flaky-demo/server.ts` / `public/`.
   Name it after the pain point (`/hydration`, `/busy-network`, `/duplicates`).
2. Add a `test.fail()` case in `tests/naive.spec.ts` that shows plain Playwright breaking.
   The test title must start with the pain point name.
3. Document the pattern in `examples/flaky-demo/README.md` with why it breaks.
4. Run `pnpm eval` and confirm the naive case is reported as "expected failure".
