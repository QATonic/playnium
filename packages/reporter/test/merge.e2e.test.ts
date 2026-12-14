import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// M4-S01: sharded CI. Each shard writes a blob report; `playwright merge-reports` replays all
// of them into one @playnium/reporter, which then appends ONE history line for the whole run.
const here = dirname(fileURLToPath(import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const reporter = join(here, '..', 'src', 'index.ts');

type Run = { runId: string; startedAt: string; durationMs: number; totals: Record<string, number>; tests: Array<{ title: string; outcome: string; attempts: string[] }> };

test('3 blob shards merged with merge-reports: one history line, all tests, totals summed; a second merge appends nothing', () => {
  const dir = mkdtempSync(join(here, '.tmp-merge-'));
  try {
    mkdirSync(join(dir, 'tests'));
    // Shards report to blob only; the merge step runs the Playnium reporter, as in the README recipe.
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests', retries: 1,
  reporter: process.env.SHARD_BLOB ? [['blob', { outputDir: process.env.SHARD_BLOB }]] : [[${JSON.stringify(reporter)}, { stdout: false }]],
});
`);
    for (const f of ['a', 'b', 'c']) {
      writeFileSync(join(dir, 'tests', `${f}.spec.ts`), `
import { test, expect } from '@playwright/test';
test('${f} passes', () => {});
test('${f} passes on retry', () => { ${f === 'b' ? 'expect(test.info().retry).toBe(1);' : ''} });
${f === 'c' ? "test('c fails', () => { throw new Error('boom'); });" : ''}
`);
    }
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.GITHUB_STEP_SUMMARY;
    const all = join(dir, 'all-blob-reports');
    mkdirSync(all);
    const shardStart = Date.now();
    const spawned: Array<{ start: number; end: number }> = [];
    for (const i of [1, 2, 3]) {
      const out = join(dir, `blob-${i}`);
      const start = Date.now();
      const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts'), `--shard=${i}/3`], { cwd: dir, env: { ...env, SHARD_BLOB: out }, encoding: 'utf8', timeout: 120_000 });
      spawned.push({ start, end: Date.now() });
      assert.ok(res.status === 0 || res.status === 1, `shard ${i}\n${res.stdout}\n${res.stderr}`);
      for (const f of readdirSync(out)) cpSync(join(out, f), join(all, f)); // what download-artifact with merge-multiple does
    }
    const merge = () => spawnSync(process.execPath, [cli, 'merge-reports', '--config', join(dir, 'playwright.config.ts'), all], {
      cwd: dir, env: { ...env, PLAYNIUM_RUN_ID: 'ci-run-42-1' }, encoding: 'utf8', timeout: 120_000,
    });
    const mergeStart = Date.now();
    const first = merge();
    assert.equal(first.status, 0, `${first.stdout}\n${first.stderr}`);
    const lines = () => readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8').trim().split('\n');
    assert.equal(lines().length, 1);
    const run = JSON.parse(lines()[0]!) as Run;
    assert.equal(run.runId, 'ci-run-42-1');
    assert.equal(run.tests.length, 7);
    assert.deepEqual(run.totals, { passed: 5, failed: 1, flaky: 1, skipped: 0, quarantined: 0 });
    // Retries stay inside a shard, and survive the merge.
    assert.deepEqual(run.tests.find((t) => t.title === 'b passes on retry')?.attempts, ['failed', 'passed']);
    // The run started when the first shard did, not when the merge ran.
    assert.ok(Date.parse(run.startedAt) >= shardStart - 1000 && Date.parse(run.startedAt) < spawned[0]!.end, run.startedAt);
    assert.ok(Date.parse(run.startedAt) < mergeStart);
    // Duration is Playwright's merged span, first shard start to last shard end (M4-S01
    // Notes). The shards ran one after another, so by causality the span is at least the gap
    // between shard 1 ending and shard 3 starting, and at most all three spawns end to end.
    assert.ok(run.durationMs >= spawned[2]!.start - spawned[0]!.end, `${run.durationMs} < gap ${spawned[2]!.start - spawned[0]!.end}`);
    assert.ok(run.durationMs <= spawned[2]!.end - spawned[0]!.start, `${run.durationMs} > span ${spawned[2]!.end - spawned[0]!.start}`);

    // The merge step re-run (a CI retry of that job): same PLAYNIUM_RUN_ID, no second line.
    const second = merge();
    assert.equal(second.status, 0, `${second.stdout}\n${second.stderr}`);
    assert.equal(lines().length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A shard job re-run whose blob is merged next to the first try's (distinct blob file names):
// both blobs hold the same test. Playwright replays blobs by shard number, then file name (not
// by time), so the re-run here is replayed FIRST. Failed, then passed on the re-run: a flake,
// like a retry-to-pass (human decision, M4-S01), with the attempts in time order.
test('the same test in two blobs (a re-run shard job): one record, attempts in time order, fail-then-pass is flaky', () => {
  const dir = mkdtempSync(join(here, '.tmp-merge-'));
  try {
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests',
  reporter: process.env.SHARD_BLOB ? [['blob', { outputDir: process.env.SHARD_BLOB, fileName: process.env.SHARD_FILE }]] : [[${JSON.stringify(reporter)}, { stdout: false }]],
});
`);
    writeFileSync(join(dir, 'tests', 'a.spec.ts'), `
import { test, expect } from '@playwright/test';
test('fails on the first try of the job only', () => { expect(process.env.FIRST_TRY).toBeFalsy(); });
`);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.GITHUB_STEP_SUMMARY;
    const all = join(dir, 'all-blob-reports');
    mkdirSync(all);
    const shard = (file: string, extra: Record<string, string>) => {
      const out = join(dir, file);
      const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts')], { cwd: dir, env: { ...env, SHARD_BLOB: out, SHARD_FILE: `${file}.zip`, ...extra }, encoding: 'utf8', timeout: 120_000 });
      assert.ok(res.status === 0 || res.status === 1, `${res.stdout}\n${res.stderr}`);
      for (const f of readdirSync(out)) cpSync(join(out, f), join(all, f));
    };
    shard('z-first-try', { FIRST_TRY: '1' }); // runs first, replayed last
    shard('a-re-run', {});
    const merge = spawnSync(process.execPath, [cli, 'merge-reports', '--config', join(dir, 'playwright.config.ts'), all], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(merge.status, 0, `${merge.stdout}\n${merge.stderr}`);
    const run = JSON.parse(readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8').trim()) as Run & { tests: Array<{ errorSignature: string | null }> };
    assert.equal(run.tests.length, 1);
    assert.deepEqual(run.tests[0]!.attempts, ['failed', 'passed']);
    assert.equal(run.tests[0]!.outcome, 'flaky');
    assert.notEqual(run.tests[0]!.errorSignature, null); // the failure is kept, as for a retry
    assert.deepEqual(run.totals, { passed: 0, failed: 0, flaky: 1, skipped: 0, quarantined: 0 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
