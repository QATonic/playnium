import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ESLint, RuleTester } from 'eslint';
import tseslint from 'typescript-eslint';
import playnium, { plugin } from '../src/index.js';

const fixture = (name: string) => fileURLToPath(new URL(`./fixtures/${name}`, import.meta.url));
// The preset alone, as a user gets it; the fixtures are plain modules, so no parser is needed.
const lint = () => new ESLint({
  overrideConfigFile: true,
  overrideConfig: [{ ...playnium, languageOptions: { ...playnium.languageOptions, sourceType: 'module', globals: { require: 'readonly' } } }],
  cwd: fileURLToPath(new URL('.', import.meta.url)),
});

test('no-playwright-internals: a file that imports internals is an error, one per import', async () => {
  const [result] = await lint().lintFiles([fixture('internals.mjs')]);
  const hits = result!.messages.filter((m) => m.ruleId === 'playnium/no-playwright-internals');
  assert.deepEqual(hits.map((m) => [m.line, m.severity]), [[2, 2], [3, 2], [4, 2], [5, 2]]);
  assert.match(hits[0]!.message, /'playwright-core\/lib\/client\/page' is a Playwright internal/);
});

test('no-playwright-internals: a clean file has no error', async () => {
  const [result] = await lint().lintFiles([fixture('clean.mjs')]);
  assert.deepEqual(result!.messages.filter((m) => m.severity === 2), []);
});

// The same rule, case by case.
// RuleTester's own describe/it run inline; each run() call is one node:test test. (Nested
// test() calls that nobody awaits are cancelled when their parent ends on Node 22 and 24.)
RuleTester.describe = (_name, fn) => { fn(); };
RuleTester.it = (_name, fn) => { fn(); };
RuleTester.itOnly = RuleTester.it;
test('no-playwright-internals: RuleTester cases', () => new RuleTester({ languageOptions: { sourceType: 'module', ecmaVersion: 'latest' } }).run('no-playwright-internals', plugin.rules!['no-playwright-internals']!, {
  valid: [
    "import { test } from '@playwright/test'",
    "import x from 'playwright-core'",
    "import x from 'playwright-core/library'", // not the lib folder
    "import x from './playwright-core/lib'",
    'const m = await import(name)', // not a literal: not judged
    "const r = require.resolve('@playwright/test')",
    "const x = require(`playwright-core/${dir}`)", // the fixed prefix does not reach lib/
    "const x = require('playwright-core/libx')",
  ],
  invalid: [
    { code: "import x from 'playwright-core/lib'", errors: [{ messageId: 'internal' }] },
    { code: "import x from '@playwright/test/lib/index.js'", errors: [{ messageId: 'internal' }] },
    { code: "export * from 'playwright/lib/x'", errors: [{ messageId: 'internal' }] },
    { code: "const x = require('playwright-core/lib/utils')", errors: [{ messageId: 'internal' }] },
    { code: "const x = require.resolve('playwright-core/lib/cli')", errors: [{ messageId: 'internal' }] },
    { code: "const x = await import(`@playwright/test/lib/y`)", errors: [{ messageId: 'internal' }] },
    { code: "const x = require(`playwright-core/lib/${name}`)", errors: [{ messageId: 'internal' }] },
    { code: "const x = module.require('playwright/lib/x')", errors: [{ messageId: 'internal' }] },
    { code: "const x = import.meta.resolve('playwright-core/lib/cli')", errors: [{ messageId: 'internal' }] },
    { code: "import x from '../node_modules/playwright-core/lib/server'", errors: [{ messageId: 'internal' }] },
  ],
}));

// TypeScript's own import forms.
test('no-playwright-internals: TypeScript forms', () => new RuleTester({ languageOptions: { parser: tseslint.parser, sourceType: 'module' } }).run('no-playwright-internals (TypeScript)', plugin.rules!['no-playwright-internals']!, {
  valid: ["import x = require('@playwright/test')", "type P = typeof import('playwright-core')", "import type { Page } from '@playwright/test'"],
  invalid: [
    { code: "import x = require('playwright-core/lib/server')", errors: [{ messageId: 'internal' }] },
    { code: "type T = typeof import('@playwright/test/lib/x')", errors: [{ messageId: 'internal' }] },
    { code: "import type { TestInfoImpl } from '@playwright/test/lib/worker/testInfo'", errors: [{ messageId: 'internal' }] },
  ],
}));

test('the preset turns the race-prone rules into errors', () => {
  const rules = playnium.rules!;
  const level = (r: string) => { const v = rules[r]; return Array.isArray(v) ? v[0] : v; };
  assert.equal(level('playwright/missing-playwright-await'), 'error');
  assert.equal(level('playwright/no-wait-for-timeout'), 'error');
  assert.equal(level('playwright/no-networkidle'), 'error');
  assert.equal(level('playwright/no-nth-methods'), 'warn');
  assert.equal(level('playwright/prefer-web-first-assertions'), 'error');
  assert.equal(level('playnium/no-playwright-internals'), 'error');
  // Built on eslint-plugin-playwright's recommended set, not instead of it.
  assert.ok(Object.keys(rules).filter((r) => r.startsWith('playwright/')).length > 10);
});

test('a missing await on a web-first assertion is reported', async () => {
  const [result] = await lint().lintText("import { test, expect } from '@playwright/test';\ntest('t', async ({ page }) => { expect(page).toHaveTitle('x'); });\n");
  assert.deepEqual(result!.messages.filter((m) => m.severity === 2).map((m) => m.ruleId), ['playwright/missing-playwright-await']);
});
