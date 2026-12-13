import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// M4-S08 under the real Playwright runner: a browser that cannot launch (its executable path
// does not exist) is an infrastructure failure, an app assertion is not. Nothing is mocked.
const here = dirname(fileURLToPath(import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const reporter = join(here, '..', 'src', 'index.ts');

test('a launch failure is recorded as infra, reported on its own, and never clustered', () => {
  // Inside the package so the temp project resolves @playwright/test.
  const dir = mkdtempSync(join(here, '.tmp-infra-'));
  try {
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests',
  reporter: [[${JSON.stringify(reporter)}, { stdout: true }]],
  use: { launchOptions: { executablePath: ${JSON.stringify(join(dir, 'no-browser', 'chrome.exe'))} } },
});
`);
    writeFileSync(join(dir, 'tests', 'infra.spec.ts'), `
import { test, expect } from '@playwright/test';
test('needs a browser', async ({ page }) => { await page.goto('about:blank'); });
test('app assertion fails', () => { expect(1).toBe(2); });
test.describe(() => {
  test.describe.configure({ retries: 1 });
  // App failure first, then something that reads as infra: the app failure is the real one.
  test('app failure then infra on retry', () => {
    if (test.info().retry === 0) expect('first').toBe('app failure');
    throw new Error('browserType.launch: simulated launch failure on the retry');
  });
});
test('passes', () => {});
`);
    const env = { ...process.env };
    delete env.GITHUB_STEP_SUMMARY; // in CI: the nested run must not add to the job summary
    delete env.NODE_TEST_CONTEXT; // set by `node --test`; must not reach the nested runner
    const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts'), '--workers=1'], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(res.status, 1, `expected the run to fail\n${res.error ?? ''}\n${res.stdout}\n${res.stderr}`);

    const run = JSON.parse(readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8').trim()) as {
      schema?: unknown;
      git?: { dirty?: unknown };
      tests: Array<{ title: string; outcome: string; category?: string; errorHead: string | null }>;
    };
    assert.equal(run.schema, 1); // M4-S09: every line says which shape it has
    assert.match(res.stdout, /\[playnium\] 1 run in history\r?\n/); // a fresh history holds this run only
    const byTitle = Object.fromEntries(run.tests.map((t) => [t.title, t]));
    assert.equal(byTitle['needs a browser']?.category, 'infra', byTitle['needs a browser']?.errorHead ?? '');
    assert.equal(byTitle['app assertion fails']?.category, undefined);
    assert.equal(byTitle['passes']?.category, undefined);
    assert.equal(byTitle['app failure then infra on retry']?.category, undefined);
    assert.match(byTitle['app failure then infra on retry']?.errorHead ?? '', /toBe/);
    // The temp project sits inside this repository: wherever git can read it, it can tell.
    if (spawnSync('git', ['rev-parse', 'HEAD'], { cwd: dir }).status === 0) assert.equal(typeof run.git?.dirty, 'boolean');

    const summary = JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8')) as { infra: number; clusters: Array<{ head: string }> };
    assert.equal(summary.infra, 1);
    // Both app failures share the toBe() signature; the launch failure is not a cluster.
    assert.equal(summary.clusters.length, 1);
    assert.match(summary.clusters[0]!.head, /toBe/);

    const html = readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8');
    const infraSection = html.slice(html.indexOf('<h2>Infrastructure failures</h2>'), html.indexOf('<h2>Failed tests</h2>'));
    assert.ok(infraSection.includes('needs a browser'), 'infra section lists the launch failure');
    assert.ok(!infraSection.includes('app assertion fails'));
    const failedSection = html.slice(html.indexOf('<h2>Failed tests</h2>'));
    assert.ok(failedSection.includes('app assertion fails'));
    assert.ok(!failedSection.includes('needs a browser'), 'the launch failure is not listed twice');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
