import { defineConfig, devices } from '@playwright/test';
import type { PlayniumOptions } from '@playnium/fixtures';

const PORT = 4310;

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
  ],
});
