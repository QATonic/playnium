# @playnium/eslint-config

An ESLint flat config for Playwright suites. It is
[`eslint-plugin-playwright`](https://github.com/mskelton/eslint-plugin-playwright)'s
`flat/recommended`, with the rules behind most race conditions raised to errors, plus one
Playnium rule that keeps Playwright's internals out of your code.

A single missing `await` lets a test end before its action or assertion runs: the test
passes, or fails somewhere else later. The plugin catches it, but only if a team turns it on.

## Install

```bash
pnpm add -D @playnium/eslint-config eslint eslint-plugin-playwright
```

Peer dependencies: `eslint >=9`, `eslint-plugin-playwright >=2` (checked with ESLint 10.17
and the plugin 2.12). The package has no runtime dependencies.

```js
// eslint.config.mjs
import playnium from '@playnium/eslint-config';

export default [
  { ...playnium, files: ['tests/**/*.ts'] },
];
```

The config sets no `files`, so scope it to your Playwright tests. It also brings no parser:
for TypeScript, add one, for example `typescript-eslint`'s:

```js
import tseslint from 'typescript-eslint';
import playnium from '@playnium/eslint-config';

export default [
  { files: ['**/*.ts'], languageOptions: { parser: tseslint.parser } },
  { ...playnium, files: ['tests/**/*.ts'] },
];
```

From CommonJS: `require('@playnium/eslint-config').default` is the config, `.plugin` the
plugin.

To use only the internals rule, for example on helper code that is not a test, take the
plugin:

```js
import { plugin } from '@playnium/eslint-config';

export default [
  { files: ['src/**/*.ts'], plugins: { playnium: plugin }, rules: { 'playnium/no-playwright-internals': 'error' } },
];
```

## Rules

Every rule of `eslint-plugin-playwright`'s `flat/recommended` stays on at its own level.
These differ from it, or are added:

| Rule | Level | Plugin default (2.12) | Why |
|---|---|---|---|
| `playwright/missing-playwright-await` | error | error | A missing `await` on a web-first assertion lets the test finish before it runs. Not caught yet: a missing `await` on an action such as `page.goto` or `locator.click`. Kept as an error explicitly, so a later change to the plugin's defaults does not lower it. |
| `playwright/no-wait-for-timeout` | error | warn | A fixed sleep is too short on a slow CI machine and wasted time on a fast one. Wait for the condition instead (`expect(...).toBeVisible()`, or Playnium's `appIdle`). |
| `playwright/no-networkidle` | error | error | Pages with polling, analytics or streams never reach `networkidle`; Playwright's docs discourage it. Kept explicit, like the await rule. |
| `playwright/no-nth-methods` | warn | off | `nth()`, `first()` and `last()` pick by position, which shifts when the page changes. A warning, because a list of equal rows sometimes has no better handle. |
| `playwright/prefer-web-first-assertions` | error | error | `expect(await locator.isVisible()).toBe(true)` checks once; `await expect(locator).toBeVisible()` retries until the page gets there. Kept explicit. |
| `playnium/no-playwright-internals` | error | (new) | Bans `playwright-core/lib`, `playwright/lib` and `@playwright/test/lib` in `import`, `export … from`, `import()`, `require()` and `require.resolve()`. Those folders are unversioned and change between minor releases; use the public API, or propose the change upstream. |

`no-playwright-internals` checks `import`, `import type`, `export … from`, `import()`,
`require()`, `require.resolve()`, `module.require()`, `import.meta.resolve()`, and with
`typescript-eslint`'s parser `import x = require(…)` and `typeof import(…)`; a path through
`node_modules/` counts too. It judges string literals, and template literals by their fixed
prefix: `import(name)` with a variable is not checked.

## How it is tested

`test/preset.test.ts` lints `test/fixtures/internals.mjs` (four internal imports, four
errors) and `test/fixtures/clean.mjs` (no error), runs the rule through ESLint's
`RuleTester`, and checks each level in the table above. This repo lints itself with the
preset: `pnpm lint`, part of `pnpm gate`.
