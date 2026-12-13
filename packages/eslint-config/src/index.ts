import type { ESLint, Linter } from 'eslint';
import playwright from 'eslint-plugin-playwright';
import { noPlaywrightInternals } from './noPlaywrightInternals.js';

/** The `playnium` ESLint plugin: Playnium's own rules. */
export const plugin: ESLint.Plugin = {
  meta: { name: '@playnium/eslint-config' },
  rules: { 'no-playwright-internals': noPlaywrightInternals },
};

const recommended = playwright.configs['flat/recommended'];

/**
 * eslint-plugin-playwright's `flat/recommended`, with the rules behind most flaky suites
 * raised to errors, plus `playnium/no-playwright-internals`. No `files`: scope it yourself,
 * e.g. `{ ...playnium, files: ['tests/**'] }`.
 */
const playnium: Linter.Config = {
  ...recommended,
  name: '@playnium/eslint-config',
  plugins: { ...recommended.plugins, playnium: plugin },
  rules: {
    ...recommended.rules,
    // A missing await lets the test finish before the action or assertion runs.
    'playwright/missing-playwright-await': 'error',
    // A fixed sleep is either too short on a slow machine or wasted on a fast one.
    'playwright/no-wait-for-timeout': 'error',
    // Pages with polling, analytics or streams never reach networkidle; Playwright discourages it.
    'playwright/no-networkidle': 'error',
    // nth()/first()/last() pick by position, which shifts when the page changes.
    'playwright/no-nth-methods': 'warn',
    // expect(await locator.isVisible()) checks once; web-first assertions retry.
    'playwright/prefer-web-first-assertions': 'error',
    'playnium/no-playwright-internals': 'error',
  },
};

export default playnium;
