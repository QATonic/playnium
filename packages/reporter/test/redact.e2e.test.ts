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
test('value wrapped in colour codes, as Playwright matchers print it', () => {
  throw new Error('Received: \\u001b[31m${FAKE_JWT}\\u001b[39m');
});
test('one unbroken oversized blob', () => {
  throw new Error('A'.repeat(6000));
});
// M4-S03: Playwright's expect shape, with the email only on the Locator: line.
test('email in the locator only', () => {
  throw new Error("expect(locator).toBeVisible() failed\\n\\nLocator: getByText('${EMAIL}')\\nExpected: visible\\nTimeout: 300ms\\n");
});
`);
    const env = { ...process.env };
    delete env.GITHUB_STEP_SUMMARY; // in CI: the nested run must not add to the job summary
    delete env.NODE_TEST_CONTEXT; // set by `node --test`; must not reach the nested runner
    const res = spawnSync(process.execPath, [cli, 'test', '--config', join(dir, 'playwright.config.ts')], { cwd: dir, env, encoding: 'utf8', timeout: 120_000 });
    assert.equal(res.status, 1, `expected the run to fail on its tests\n${res.error ?? ''}\n${res.stdout}\n${res.stderr}`);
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
  assert.equal(clusters.length, 4);
  assert.equal(clusters[0]!.count, 2);
  assert.match(clusters[0]!.head, /^Error: 401 from \/api\/me for \[redacted:email\] order \[redacted:custom\] with session \[redacted:jwt\]/);
  const heads = clusters.map((c) => c.head);
  // Colour codes are gone, and with them the reason the JWT rule used to miss this one.
  assert.ok(heads.includes('Error: Received: [redacted:jwt]'), heads.join(' | '));
  // An oversized blob keeps its cluster instead of vanishing with an empty signature.
  assert.ok(heads.includes('Error: [truncated]'), heads.join(' | '));
  // The Locator: line is part of the signature (M4-S03), redacted before it is stored, and
  // the report shows it under the cluster's headline.
  const stored = (JSON.parse(out.history.trim()) as { tests: Array<{ title: string; errorSignature: string | null }> }).tests;
  const sig = stored.find((t) => t.title === 'email in the locator only')?.errorSignature ?? '';
  assert.match(sig, /locator: getByText\('\[redacted:email\]'\)$/, sig);
  assert.ok(out.html.includes("getByText(&#39;[redacted:email]&#39;)") || out.html.includes("getByText('[redacted:email]')"), 'report does not show the locator');
  assert.ok(!out.history.includes('\u001b'), 'history contains colour codes');
});

test('control: with redaction switched off the same run does leak', () => {
  // Proves the grep above can fail.
  const out = run(', redact: { builtins: false }');
  assert.ok(out.history.includes(FAKE_JWT));
  assert.ok(out.summary.includes(EMAIL));
});
