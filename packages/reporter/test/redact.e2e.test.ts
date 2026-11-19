import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FAKE_JWT } from './fakes.js';

// Runs the real reporter under the real Playwright runner (no browser: the tests only
// throw) and greps everything it wrote. Nothing is mocked.
const here = dirname(fileURLToPath(import.meta.url));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const reporter = join(here, '..', 'src', 'index.ts');

const EMAIL = 'jane.doe@example.com';
const ORDER = 'ORD-48213';

function run(redactOption: string): { history: string; summary: string; html: string } {
  // Inside the package so the temp project resolves @playwright/test.
  const dir = mkdtempSync(join(here, '.tmp-redact-'));
  try {
    mkdirSync(join(dir, 'tests'));
    writeFileSync(join(dir, 'playwright.config.ts'), `
import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests',
  reporter: [[${JSON.stringify(reporter)}, { stdout: false${redactOption} }]],
});
`);
    writeFileSync(join(dir, 'tests', 'leak.spec.ts'), `
import { test } from '@playwright/test';
test('api rejects the session', () => {
  throw new Error('401 from /api/me for ${EMAIL} order ${ORDER} with session ${FAKE_JWT} ' + 'x'.repeat(300));
});
test('second test, same failure, different user', () => {
  throw new Error('401 from /api/me for someone.else@example.org order ORD-7 with session ${FAKE_JWT} ' + 'x'.repeat(300));
});
`);
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT; // set by `node --test`; must not reach the nested runner
    const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts')], { cwd: dir, env, encoding: 'utf8' });
    assert.equal(res.status, 1, `expected the run to fail on its two tests\n${res.stdout}\n${res.stderr}`);
    return {
      history: readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8'),
      summary: readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8'),
      html: readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('history, summary and report never contain a redacted value', () => {
  const out = run(', redact: { patterns: [/ORD-\\d+/] }');
  for (const [name, text] of Object.entries(out)) {
    assert.ok(!text.includes(FAKE_JWT), `${name} contains the JWT`);
    assert.ok(!text.includes(FAKE_JWT.split('.')[1]!), `${name} contains the JWT payload`);
    assert.ok(!text.includes(EMAIL), `${name} contains the email`);
    assert.ok(!text.includes(ORDER), `${name} contains the custom-pattern match`);
    assert.ok(text.includes('[redacted:jwt]'), `${name} shows no jwt placeholder`);
  }
  // Both failures differ only in redacted values, so they land in one cluster.
  const { clusters } = JSON.parse(out.summary) as { clusters: Array<{ head: string; count: number }> };
  assert.equal(clusters.length, 1);
  assert.equal(clusters[0]!.count, 2);
  assert.match(clusters[0]!.head, /^Error: 401 from \/api\/me for \[redacted:email\] order \[redacted:custom\] with session \[redacted:jwt\]/);
});

test('control: with redaction switched off the same run does leak', () => {
  // Proves the grep above can fail.
  const out = run(', redact: { builtins: false }');
  assert.ok(out.history.includes(FAKE_JWT));
  assert.ok(out.summary.includes(EMAIL));
});
