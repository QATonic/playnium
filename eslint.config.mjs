// Lints this repo with Playnium's own preset (M1-S06). The preset carries no parser (users
// bring theirs), so TypeScript files get typescript-eslint's here. `pnpm lint` builds the
// preset first: this file imports its dist/, like the examples import the other packages.
import tseslint from 'typescript-eslint';
import playnium, { plugin } from './packages/eslint-config/dist/index.js';

export default [
  {
    ignores: [
      '**/dist/**', '**/node_modules/**', '**/.turbo/**',
      '**/test-results*/**', '**/playwright-report/**', '**/playnium-report*/**', '**/blob-report/**', '**/.playnium/**',
      'packages/reporter/test/.tmp-*/**', 'examples/flaky-demo/.tmp-nested-*/**',
      // Deliberately bad code: the rule's own fixture.
      'packages/eslint-config/test/fixtures/**',
    ],
  },
  { files: ['**/*.{ts,mts,cts}'], languageOptions: { parser: tseslint.parser, sourceType: 'module' } },
  // Everywhere: no Playwright internals (non-negotiable 1; scripts/check-internals.mjs greps too).
  { files: ['**/*.{ts,mts,cts,js,mjs}'], plugins: { playnium: plugin }, rules: { 'playnium/no-playwright-internals': 'error' } },
  // The preset's Playwright rules where Playwright tests live; the packages' unit tests use node:test.
  { ...playnium, files: ['examples/*/tests/**/*.{ts,mts,js,mjs}'] },
  // The evals assert a fixture's post-condition once, right after the call: a retrying
  // assertion would wait for the page and let a fixture that does nothing pass (CLAUDE.md,
  // "Eval harness"). Off here only; on for user suites.
  {
    files: ['examples/*/tests/**/*.{ts,mts,js,mjs}'],
    rules: { 'playwright/prefer-web-first-assertions': 'off', 'playwright/prefer-to-have-count': 'off' },
  },
];
