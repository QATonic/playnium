// Fixture for no-playwright-internals: every import below reaches into Playwright internals.
import { Page } from 'playwright-core/lib/client/page';
export { TestInfoImpl } from '@playwright/test/lib/worker/testInfo';
const server = require('playwright-core/lib/server');
const late = await import('playwright/lib/index');
