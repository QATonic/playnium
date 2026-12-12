import { defineConfig, devices } from '@playwright/test';
import type { PlayniumOptions } from '@playnium/fixtures';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const PORT = 4310;
const here = dirname(fileURLToPath(import.meta.url));
// Set by scripts/stress.mjs (eval:stress): the stress run writes its own report, JSON and
// history, so it never overwrites the gate's or adds repeated runs to the flake history.
const stress = process.env.PLAYNIUM_EVAL_STRESS === '1';

export default defineConfig<{ playnium: PlayniumOptions }>({
  testDir: 'tests',
  fullyParallel: true,
  retries: 0,
  timeout: 20_000,
  outputDir: stress ? 'test-results-stress' : 'test-results',
  reporter: [
    ['list'],
    stress
      ? ['@playnium/reporter', { outputDir: 'playnium-report-stress', historyFile: join(here, '.playnium', 'stress-history.jsonl') }]
      : ['@playnium/reporter', { outputDir: 'playnium-report' }],
    // Read by scripts/check-eval.mjs to check *why* each naive case failed. Inside the output
    // directory, which Playwright empties at the start of every run, so it is never stale.
    ['json', { outputFile: stress ? 'test-results-stress/eval-report.json' : 'test-results/eval-report.json' }],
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
