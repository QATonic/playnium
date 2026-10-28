---
name: write-fixture
description: Scaffold a new @playnium/fixtures fixture with its red-to-green eval scenario and README section. Use when adding any new readiness, auth, isolation, or locator helper.
---

# /write-fixture <name> "<one-line pain point>"

1. Confirm the pain point maps to a verified item in `ROADMAP.md`. If not, stop and ask.
2. Create `packages/fixtures/src/<name>.ts` exporting:
   - `<name>Options` type with defaults
   - the helper function
   - a `<name>Fixture` object usable in `test.extend()`
3. Export from `packages/fixtures/src/index.ts` and add it to the bundled `test`.
4. In `examples/flaky-demo`:
   - add or reuse a server route/page that reproduces the pain point
   - add a `test.fail()` case to `tests/naive.spec.ts` using plain Playwright
   - add a passing case to `tests/playnium.spec.ts` using the fixture
5. Add a README section: problem → example → options → limits.
6. Run `pnpm typecheck && pnpm build && pnpm eval`. Report the before/after result.

Hand off to `cold-reviewer` before merging.
