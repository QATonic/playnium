import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// M4-S10: a real Playwright run with --repeat-each=2 (no browser: the tests only throw).
// Repetitions used to share one record, and the last one to finish overwrote the others.
const here = dirname(fileURLToPath(import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const reporter = join(here, '..', 'src', 'index.ts');

test('two repetitions, first fails and second passes: one failed, one passed, one cluster', () => {
  const dir = mkdtempSync(join(here, '.tmp-repeat-'));
  try {
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'tests', reporter: [[${JSON.stringify(reporter)}, { stdout: false }]] });
`);
    writeFileSync(join(dir, 'tests', 'repeat.spec.ts'), `
import { test, expect } from '@playwright/test';
test('fails on the first repetition only', () => { expect(test.info().repeatEachIndex).toBe(1); });
test('always passes', () => {});
`);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // set by \`node --test\`; must not reach the nested runner
    // One worker, so the first repetition finishes first: the old code then kept the pass.
    const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts'), '--repeat-each=2', '--workers=1'], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(res.status, 1, `expected the run to fail\n${res.error ?? ''}\n${res.stdout}\n${res.stderr}`);

    const summary = JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8')) as {
      totals: { passed: number; failed: number }; flakyInHistory: number; clusters: Array<{ count: number }>;
    };
    assert.deepEqual(summary.totals, { passed: 3, failed: 1, flaky: 0, skipped: 0 });
    assert.equal(summary.clusters.length, 1);
    assert.equal(summary.clusters[0]!.count, 1);
    // A pass and a fail of one test in one run is a flaky event for it.
    assert.equal(summary.flakyInHistory, 1);

    const run = JSON.parse(readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8').trim()) as {
      tests: Array<{ id: string; title: string; outcome: string; attempts: string[]; repeatEachIndex?: number }>;
    };
    const mixed = run.tests.filter((t) => t.title === 'fails on the first repetition only').sort((a, b) => a.repeatEachIndex! - b.repeatEachIndex!);
    assert.deepEqual(mixed.map((t) => [t.repeatEachIndex, t.outcome, t.attempts.length]), [[0, 'unexpected', 1], [1, 'expected', 1]]);
    assert.equal(mixed[0]!.id, mixed[1]!.id); // same test, two samples
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
