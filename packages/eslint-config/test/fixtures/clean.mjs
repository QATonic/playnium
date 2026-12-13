// Fixture for no-playwright-internals: public entry points only.
import { test, expect } from '@playwright/test';
import { chromium } from 'playwright-core';
import { devices } from 'playwright';
const lib = await import('my-playwright-lib');
const helper = require('./lib/playwright-core/lib');
test('ok', async ({ page }) => { await expect(page).toHaveTitle(/x/); });
