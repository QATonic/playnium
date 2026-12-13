import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// M4-S04: a real Playwright run (no browser: the test writes its own attachments and throws).
const here = dirname(fileURLToPath(import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const reporter = join(here, '..', 'src', 'index.ts');

test('a failed test links its trace and attachments, inlines small Playnium markdown, and the links survive a move', () => {
  const dir = mkdtempSync(join(here, '.tmp-attach-'));
  const moved = mkdtempSync(join(here, '.tmp-attach-moved-'));
  try {
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
// outputDir set: Playwright's default is next to the nearest package.json, outside this folder.
export default defineConfig({ testDir: 'tests', outputDir: 'test-results', use: { trace: 'on' }, reporter: [[${JSON.stringify(reporter)}, { stdout: false }]] });
`);
    writeFileSync(join(dir, 'tests', 'attach.spec.ts'), `
import { test } from '@playwright/test';
import { writeFileSync } from 'node:fs';
test('fails with attachments', async ({}, testInfo) => {
  const small = testInfo.outputPath('playnium-note.md');
  writeFileSync(small, '## Verdict\\nsecret: token=abc123def456ghi789\\n<b>not html</b>\\n');
  await testInfo.attach('playnium-note.md', { path: small, contentType: 'text/markdown' });
  const big = testInfo.outputPath('playnium-big.md');
  writeFileSync(big, '# Big\\n' + 'x'.repeat(70 * 1024));
  await testInfo.attach('playnium-big.md', { path: big, contentType: 'text/markdown' });
  await testInfo.attach('playnium-memo.md', { body: '## From memory', contentType: 'text/markdown' });
  throw new Error('deliberate failure');
});
`);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // set by \`node --test\`; must not reach the nested runner
    const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts'), '--workers=1'], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(res.status, 1, `expected the run to fail\n${res.error ?? ''}\n${res.stdout}\n${res.stderr}`);

    const html = readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8');
    // Inline, escaped and redacted; the big one is linked instead; the in-memory one is inline too.
    assert.match(html, /<summary>playnium-note\.md<\/summary><pre>## Verdict/);
    assert.ok(html.includes('&lt;b&gt;not html&lt;/b&gt;'));
    assert.ok(!html.includes('abc123def456ghi789'), 'the token is redacted');
    assert.ok(!html.includes('x'.repeat(1000)), 'the big file is not inlined');
    // Playwright copies a path attachment under `attachments/<name>-<hash>`; the link follows it.
    assert.match(html, /<a href="\.\.\/test-results\/[^"]+\.md">playnium-big\.md<\/a>/);
    assert.match(html, /<summary>playnium-memo\.md<\/summary><pre>## From memory/);
    assert.match(html, /<code>npx playwright show-trace "test-results\/[^"]+\/trace\.zip"<\/code>/);

    // Move the report and test-results together: every link still resolves.
    cpSync(join(dir, 'playnium-report'), join(moved, 'playnium-report'), { recursive: true });
    cpSync(join(dir, 'test-results'), join(moved, 'test-results'), { recursive: true });
    const hrefs = [...html.matchAll(/<a href="([^"]+)">/g)].map((m) => decodeURIComponent(m[1]!));
    assert.ok(hrefs.some((h) => h.endsWith('/trace.zip')), `a trace link in ${hrefs.join(', ')}`);
    for (const href of hrefs) {
      assert.ok(!/^[a-z]+:|^\//i.test(href), `relative: ${href}`);
      assert.ok(existsSync(join(moved, 'playnium-report', href)), `resolves after the move: ${href}`);
    }

    // History keeps the references, never the bodies.
    const run = JSON.parse(readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8').trim()) as { tests: Array<{ attachments?: Array<{ name: string; path?: string }> }> };
    const names = run.tests[0]!.attachments!.map((a) => a.name);
    for (const n of ['trace', 'playnium-note.md', 'playnium-big.md', 'playnium-memo.md']) assert.ok(names.includes(n), `${n} in ${names.join(', ')}`);
    assert.ok(!readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8').includes('From memory'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(moved, { recursive: true, force: true });
  }
});
