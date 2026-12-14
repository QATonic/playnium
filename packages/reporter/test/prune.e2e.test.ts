import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// M4-S07: a real Playwright run (no browser) with a seeded history. The reporter appends this
// run, prunes to 90% of the cap it crossed, then analyzes the pruned file.
const here = dirname(fileURLToPath(import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const reporter = join(here, '..', 'src', 'index.ts');

const seedRun = (i: number) => JSON.stringify({ schema: 1, runId: `seed-${i}`, startedAt: `2026-12-01T00:00:${String(i).padStart(2, '0')}.000Z`, durationMs: 1, totals: { passed: 1, failed: 0, flaky: 0, skipped: 0 }, tests: [] });
const SEED = Array.from({ length: 25 }, (_, i) => seedRun(i + 1)).join('\n') + '\n';

const nested = (options: string) => {
  const dir = mkdtempSync(join(here, '.tmp-prune-'));
  mkdirSync(join(dir, 'tests'));
  mkdirSync(join(dir, '.playnium'));
  writeFileSync(join(dir, '.playnium', 'history.jsonl'), SEED);
  writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({ testDir: 'tests', reporter: [[${JSON.stringify(reporter)}, ${options}]] });
`);
  writeFileSync(join(dir, 'tests', 'a.spec.ts'), `import { test } from '@playwright/test';\ntest('passes', () => {});\n`);
  const env: NodeJS.ProcessEnv = { ...process.env, PLAYNIUM_RUN_ID: 'this-run' };
  delete env.NODE_TEST_CONTEXT;
  delete env.GITHUB_STEP_SUMMARY;
  const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts'), '--workers=1'], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
  return { dir, res, text: () => readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8') };
};

test('26 runs over maxRuns 20: the newest 18 stay, in order, and the run says so on stderr', () => {
  const { dir, res, text } = nested(`{ stdout: false, window: 5, history: { maxRuns: 20 } }`);
  try {
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const lines = text().split('\n').filter(Boolean);
    assert.equal(lines.length, 18);
    assert.deepEqual(lines.slice(0, 17), SEED.split('\n').filter(Boolean).slice(8));
    assert.equal((JSON.parse(lines[17]!) as { runId: string }).runId, 'this-run');
    assert.match(res.stderr, /\[playnium\] history pruned: 26 → 18 runs/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('under the default caps the file is only appended to, byte for byte', () => {
  const { dir, res, text } = nested(`{ stdout: false }`);
  try {
    assert.equal(res.status, 0, `${res.stdout}\n${res.stderr}`);
    const after = text();
    assert.ok(after.startsWith(SEED), 'the seeded lines are untouched');
    assert.equal(after.slice(SEED.length).split('\n').filter(Boolean).length, 1);
    assert.doesNotMatch(res.stderr, /history pruned/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
