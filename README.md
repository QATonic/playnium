# Playnium

**The companion layer that makes Playwright suites stable, observable, and agent-ready.**

Playnium improves Playwright. It never replaces it, forks it, or patches its internals.
Every package is a thin extension on public APIs — `test.extend()`, the `Reporter`
interface, `addInitScript`, and CLI wrapping — so you keep Playwright, your tests, and
your upgrade path.

## 60 seconds

```bash
npm i -D @playnium/fixtures @playnium/reporter
```

```ts
// tests/product.spec.ts
import { test, expect } from '@playnium/fixtures';

test('product details', async ({ page, gotoReady, safeClick, appIdle }) => {
  await gotoReady('/products/42');                                   // interactive, not just painted
  await safeClick(page.getByRole('button', { name: 'Show specs' })); // waits for a handler, clicks once
  await appIdle();                                                   // the app's own requests are done
  await expect(page.getByRole('table', { name: 'Specifications' })).toBeVisible();
});
```

```ts
// playwright.config.ts
reporter: [['list'], ['html'], ['@playnium/reporter']],
```

## Packages

| package | solves |
|---|---|
| [`@playnium/fixtures`](packages/fixtures) | hydration dead-clicks · `networkidle` that never settles · app-level pending work · strict-mode violations explained |
| [`@playnium/reporter`](packages/reporter) | run history · flake scoring across runs · failure clustering · phone-readable HTML |

Every fixture ships with a reproducible red-to-green eval in [`examples/flaky-demo`](examples/flaky-demo):
plain Playwright fails, Playnium passes, and CI enforces it. Two gaps remain: the
strict-mode explainer's output is not yet checked by its eval (X-S05), and React's detector
is not yet tested during selective hydration (X-S08). Real React and Vue pages are in
[`examples/frameworks`](examples/frameworks) (X-S06).

**Status (2026-11-30):** not yet on npm. A CTO review found issues to fix before the first
publish (the `safeClick` double-click is fixed in M1-S11; others remain). See each
package's **Known issues** / **Limits** section and [`docs/plan.md`](docs/plan.md).

## Why

Playwright is the best browser automation framework available. The pain shows up
around it: async-state flakiness, SSR hydration, auth overhead, CI scaling, reports
that forget everything after one run, and — now — AI agents that burn tokens and
heal tests into silence. We verified each of those against primary sources before
writing a line of code. See [ROADMAP.md](ROADMAP.md) for the nine modules.

## Developing

```bash
pnpm install
pnpm --filter @playnium/example-flaky-demo exec playwright install chromium
pnpm build && pnpm typecheck && pnpm eval
```

This repo is built with Claude Code. Read [CLAUDE.md](CLAUDE.md) for the rules,
`.claude/agents/` for the roles, and `.claude/skills/` for the workflows.

## License

Apache-2.0.
