import { defineConfig, devices } from '@playwright/test';
import type { PlayniumOptions } from '@playnium/fixtures';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4310;
const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig<{ playnium: PlayniumOptions }>({
  testDir: 'tests',
  fullyParallel: true,
  retries: 0,
  timeout: 20_000,
  reporter: [
    ['list'],
    ['@playnium/reporter', { outputDir: 'playnium-report' }],
    // Read by scripts/check-eval.mjs to check *why* each naive case failed. Inside
    // test-results/, which Playwright empties at the start of every run, so it is never stale.
    ['json', { outputFile: 'test-results/eval-report.json' }],
  ],
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    playnium: {
      appIdle: { ignore: ['/api/heartbeat'] },
    },
  },
  webServer: {
    command: 'npx tsx server.ts',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT) },
  },
  projects: [
    // Plain Playwright. Every test here is `test.fail()` — it documents the pain point.
    { name: 'naive', testMatch: /naive\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    // Same scenarios with Playnium fixtures. Every test here must pass.
    { name: 'playnium', testMatch: /playnium\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    // Suite-level Playnium settings that file-level `test.use({ playnium })` overrides must
    // keep, or switch off explicitly (M1-S14). A project-level `playnium` replaces the one
    // above: Playwright merges `use` one key deep, so `ignore` is repeated here.
    {
      name: 'suite-options',
      testMatch: /suite-options\.spec\.ts/,
      use: {
        ...devices['Desktop Chrome'],
        playnium: {
          appIdle: { ignore: ['/api/heartbeat'] },
          auth: {
            login: async ({ request }) => {
              await request.post('/api/login', { data: { user: 'suite-options', password: 'demo-password' }, failOnStatusCode: true });
            },
          },
        },
      },
    },
    // API-only tests with Playnium's `test` and no usable browser (M1-S15): the executable
    // path does not exist, so any browser launch fails the test that caused it.
    {
      name: 'api-only',
      testMatch: /api-only\.spec\.ts/,
      use: { ...devices['Desktop Chrome'], launchOptions: { executablePath: join(here, '.no-browser', 'chrome.exe') } },
    },
  ],
});
