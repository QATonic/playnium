import { defineConfig, devices } from '@playwright/test';

const PORT = 4320;
// Set by scripts/stress.mjs: the stress run writes its own outputs.
const stress = process.env.PLAYNIUM_EVAL_STRESS === '1';

export default defineConfig({
  testDir: 'tests',
  fullyParallel: true,
  retries: 0,
  timeout: 20_000,
  outputDir: stress ? 'test-results-stress' : 'test-results',
  reporter: [
    ['list'],
    // Read by scripts/check-eval.mjs: outcomes, and why each naive case failed.
    ['json', { outputFile: stress ? 'test-results-stress/eval-report.json' : 'test-results/eval-report.json' }],
  ],
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  webServer: {
    command: 'npx tsx server.ts',
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    env: { PORT: String(PORT) },
  },
  projects: [
    // Plain Playwright: every test is test.fail() with the error it must fail with.
    { name: 'naive', testMatch: /naive\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
    // The same pages with gotoReady: every test must pass.
    { name: 'playnium', testMatch: /playnium\.spec\.ts/, use: { ...devices['Desktop Chrome'] } },
  ],
});
