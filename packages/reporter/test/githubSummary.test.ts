import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { failureClusters, flakeScores, infraFailures } from '../src/analyze.js';
import { githubSummary, SUMMARY_MAX_BYTES, writeGithubSummary } from '../src/githubSummary.js';
import { PASSED } from './fakes.js';
import type { Decision } from '../src/decision.js';
import type { Outcome, RunRecord, TestRecord } from '../src/types.js';

// M4-S05: the markdown block appended to $GITHUB_STEP_SUMMARY. The fixture below (3 runs, 3
// clusters, 5 flaky tests) is frozen in fixtures/github-summary.snapshot.md, reviewed by a
// human; UPDATE_SNAPSHOT=1 rewrites it.
const here = dirname(fileURLToPath(import.meta.url));
const snapshotFile = join(here, 'fixtures', 'github-summary.snapshot.md');

const rec = (title: string, outcome: Outcome, error?: [head: string, signature: string]): TestRecord => ({
  id: `chromium::tests/checkout.spec.ts::${title}`, title, file: 'tests/checkout.spec.ts', project: 'chromium', outcome,
  attempts: outcome === 'flaky' ? ['failed', 'passed'] : [outcome === 'unexpected' ? 'failed' : 'passed'], durationMs: 10,
  errorHead: error?.[0] ?? null, errorSignature: error?.[1] ?? null,
});
const run = (i: number, tests: TestRecord[]): RunRecord => {
  const totals = { passed: 0, failed: 0, flaky: 0, skipped: 0 };
  for (const t of tests) totals[t.outcome === 'expected' ? 'passed' : t.outcome === 'unexpected' ? 'failed' : t.outcome === 'flaky' ? 'flaky' : 'skipped']++;
  return { runId: `run-${i}`, startedAt: `2026-12-1${i}T10:00:00.000Z`, durationMs: 61_000, git: { branch: 'main', sha: `abcdef12345${i}`, dirty: false }, totals, tests };
};
const TIMEOUT: [string, string] = ['Error: expect(locator).toBeVisible() failed', "Error: expect(locator).toBeVisible() failed · locator: getByRole('button', { name: 'Pay' })"];
const TOTAL: [string, string] = ['Error: expect(locator).toHaveText(expected) failed', "Error: expect(locator).toHaveText(expected) failed · locator: getByTestId('total')"];
const API: [string, string] = ['Error: POST /api/orders returned 500 | retry later', 'Error: POST <url> returned <n> | retry later'];
// Five tests that flip between runs; three failure kinds in the latest run.
const flippy = ['adds a coupon', 'removes an item', 'changes the quantity', 'pays by card', 'pays by invoice'];
const runs: RunRecord[] = [0, 1, 2].map((i) =>
  run(i, [
    ...flippy.map((t, k) => ((i + k) % 2 === 0 ? rec(t, 'expected') : rec(t, 'flaky'))),
    rec('shows the total', i === 2 ? 'unexpected' : 'expected', i === 2 ? TOTAL : undefined),
    rec('places the order', i === 2 ? 'unexpected' : 'expected', i === 2 ? API : undefined),
    rec('pays with the saved card', i === 2 ? 'unexpected' : 'expected', i === 2 ? TIMEOUT : undefined),
    rec('pays with a new card', i === 2 ? 'unexpected' : 'expected', i === 2 ? TIMEOUT : undefined),
    rec('applies tax', 'expected'),
  ]),
); // oldest first, as HistoryStore.read returns them
const latest = runs.at(-1)!;
const FAILED: Decision = { inputStatus: 'failed', effectiveStatus: 'failed', reasons: ['unexpected_failure'], counts: { unexpected_failure: 4 }, flaky: 0, noTestRan: false, override: undefined };
const args = { decision: FAILED, latest, runs, scores: flakeScores(runs), clusters: failureClusters(runs), infra: infraFailures(latest), reportUrl: 'https://github.com/acme/shop/actions/runs/42' };

test('the summary of the fixture run matches the reviewed snapshot', () => {
  const md = githubSummary(args);
  if (process.env.UPDATE_SNAPSHOT === '1' || !existsSync(snapshotFile)) {
    writeFileSync(snapshotFile, md);
    if (process.env.UPDATE_SNAPSHOT !== '1') assert.fail('no snapshot yet: wrote github-summary.snapshot.md, review it and run again');
    return;
  }
  assert.equal(md, readFileSync(snapshotFile, 'utf8').replace(/\r\n/g, '\n'));
});

test('3 clusters and 5 flaky tests fit in 2 KB', () => {
  assert.equal(args.clusters.length, 3);
  assert.equal(args.scores.filter((s) => s.score > 0).length, 5);
  const bytes = Buffer.byteLength(githubSummary(args));
  assert.ok(bytes <= 2048, `${bytes} bytes`);
});

test('the decision comes first, and with every reason at once the block still fits', () => {
  assert.ok(githubSummary(args).startsWith('### Playnium\n\n**Run failed: 4 tests failed**\n'));
  const codes = ['unexpected_failure', 'flaky_policy', 'infrastructure_failure', 'hook_failure', 'global_error', 'incomplete_run', 'unawaited_assertion'] as const;
  const all: Decision = { ...FAILED, reasons: [...codes], counts: Object.fromEntries(codes.map((c) => [c, 123_456])) };
  const long = Array.from({ length: 8 }, (_, i) => ({ signature: `s${i}`, head: `Error: ${'x'.repeat(300)}`, count: 1, tests: [], runs: ['r'] }));
  const md = githubSummary({ ...args, decision: all, clusters: long });
  assert.ok(Buffer.byteLength(md) <= SUMMARY_MAX_BYTES, `${Buffer.byteLength(md)} bytes`);
  assert.match(md, /123456 assertions nobody awaited/);
});

test('errors outside any test: how many and the first one, escaped, and the block still fits (M4-S14)', () => {
  const md = githubSummary({ ...args, runErrors: { count: 2, first: 'Error: a | b `x` <img src=x>' } });
  assert.match(md, /2 errors outside any test\. The first: ``Error: a \\\| b `x` <img src=x>``/);
  assert.ok(!githubSummary(args).includes('outside any test'));
  const wide = '🧪'.repeat(300);
  const reasons = ['unexpected_failure', 'flaky_policy', 'infrastructure_failure', 'hook_failure', 'global_error', 'incomplete_run', 'unawaited_assertion'] as const;
  const decision: Decision = { ...FAILED, reasons: [...reasons], counts: Object.fromEntries(reasons.map((r) => [r, 12])) };
  const scores = Array.from({ length: 8 }, (_, i) => ({ id: `${i}`, title: wide, file: wide, project: wide, score: 0.5, trend: '✗'.repeat(20), runsSeen: 20 }));
  const wideRun = { ...latest, git: { branch: wide, sha: 'abcdef1234', dirty: false } };
  const long = Array.from({ length: 8 }, (_, i) => ({ signature: `${wide}${i}`, head: wide, count: 1, tests: [], runs: ['r'] }));
  const big = githubSummary({ ...args, decision, latest: wideRun, scores, infra: latest.tests, window: 3, replay: true, clusters: long, runErrors: { count: 3, first: wide } });
  assert.match(big, /3 errors outside any test\. The first: `🧪+…`/u);
  assert.match(big, /top 1 of 8/);
  assert.ok(Buffer.byteLength(big) <= SUMMARY_MAX_BYTES, `${Buffer.byteLength(big)} bytes`);
});

test('top 5 of each, with the number left out', () => {
  const many = Array.from({ length: 8 }, (_, i) => ({ signature: `s${i}`, head: `Error: ${i}`, count: 1, tests: [], runs: ['r'] }));
  const md = githubSummary({ ...args, clusters: many });
  assert.equal((md.match(/^\| 1 \|/gm) ?? []).length, 5);
  assert.match(md, /top 5 of 8/);
});

test('error text and titles cannot break the table or inject markup', () => {
  const evil = "Error: a | b `x` <img src=x onerror=alert(1)> [link](javascript:alert(1)) *bold*";
  const md = githubSummary({
    ...args,
    clusters: [{ signature: `${evil} · locator: getByText('|\`')`, head: evil, count: 1, tests: [], runs: ['r'] }],
    scores: [{ id: 'x', title: '<b>|`*_[x](y)', file: 'a|b.ts', project: 'p', score: 0.5, trend: '✓✗', runsSeen: 2 }],
  });
  const rows = md.split('\n').filter((l) => l.startsWith('| 1 |') || l.startsWith('| 50% |'));
  assert.equal(rows.length, 2);
  // Every row keeps its column count: an unescaped | would add a cell.
  for (const row of rows) assert.equal(row.replace(/\\\|/g, '').split('|').length - 2, 3, row);
  // The error is one code span whose fence (``) outlasts the backticks inside it: markup in it
  // is shown, not rendered.
  assert.ok(rows[0]!.includes('| ``Error: a \\| b `x` <img src=x onerror=alert(1)>'), rows[0]);
  // A title is text with markdown and HTML characters escaped.
  assert.ok(rows[1]!.includes('\\<b\\>\\|\\`\\*\\_\\[x\\]\\(y\\)'), rows[1]);
});

test('long text is clipped, so a huge error does not blow the summary', () => {
  const head = 'Error: ' + 'x'.repeat(5000);
  const md = githubSummary({ ...args, clusters: [{ signature: head, head, count: 1, tests: [], runs: ['r'] }] });
  assert.ok(Buffer.byteLength(md) <= 2048, `${Buffer.byteLength(md)} bytes`);
});

// Long but ordinary text at every clip limit: a chained locator, a long title and path.
const longCluster = (i: number) => {
  const head = `Error: expect(locator).toHaveText(expected) failed while checking the order summary panel ${i}`.padEnd(140, 'x');
  const target = `getByRole('region', { name: 'Order summary' }).getByRole('row').nth(${i}).getByText('Total')`;
  return { signature: `${head} · locator: ${target}`, head, count: 3, tests: [], runs: ['r'] };
};
const longFlaky = (i: number) => ({
  id: `f${i}`, runsSeen: 20, score: 0.5 - i / 100,
  title: `checkout ${i} applies a coupon, changes the quantity and pays with a saved card in euros`,
  file: `tests/e2e/checkout/payments/saved-card-${i}.spec.ts`, project: 'chromium-desktop-large',
  trend: '✓~✓✓✗✓~✓✓✓~✓✓✗✓~✓✓✓~',
});

test('3 clusters and 5 flaky tests with text at every clip limit: all rows, within 2 KB', () => {
  const md = githubSummary({ ...args, clusters: [0, 1, 2].map(longCluster), scores: [0, 1, 2, 3, 4].map(longFlaky) });
  assert.ok(Buffer.byteLength(md) <= SUMMARY_MAX_BYTES, `${Buffer.byteLength(md)} bytes`);
  assert.equal((md.match(/^\| 3 \|/gm) ?? []).length, 3);
  assert.equal((md.match(/^\| \d+% \|/gm) ?? []).length, 5);
});

test('past 2 KB, rows are dropped (flaky first) and the heading says how many are left out', () => {
  const evil = (i: number) => '`|<>&'.repeat(60) + i;
  const md = githubSummary({
    ...args,
    clusters: [0, 1, 2, 3, 4].map((i) => ({ signature: evil(i), head: evil(i), count: 2, tests: [], runs: ['r'] })),
    scores: [0, 1, 2, 3, 4].map((i) => ({ ...longFlaky(i), title: evil(i), file: evil(i), project: evil(i) })),
  });
  assert.ok(Buffer.byteLength(md) <= SUMMARY_MAX_BYTES, `${Buffer.byteLength(md)} bytes`);
  assert.match(md, /Flaky tests, last 3 runs \(top \d of 5\)/);
});

test('the trend keeps its newest runs when clipped', () => {
  const trend = '✗'.repeat(10) + '✓'.repeat(20);
  const md = githubSummary({ ...args, scores: [{ ...longFlaky(0), trend }] });
  assert.ok(md.includes('`…' + '✓'.repeat(19) + '`'), md);
});

test('a title cannot become a link, a mention or an issue reference', () => {
  const md = githubSummary({ ...args, scores: [{ ...longFlaky(0), title: 'see https://evil.example www.evil.example a@b.co @team #12' }] });
  const row = md.split('\n').find((l) => l.startsWith('| 50% |'))!;
  for (const raw of ['https://', 'www.', '@b', '@team', '#12']) assert.ok(!row.includes(raw), `${raw} in ${row}`);
});

test('a full window says there are older runs; a red run without clusters does not say "No failures"', () => {
  const md = githubSummary({ ...args, window: 3 });
  assert.match(md, /3\+ runs in history \(the last 3 analyzed\)/);
  const red = { ...runs.at(-1)!, totals: { passed: 0, failed: 1, flaky: 0, skipped: 0 } };
  const infraOnly = githubSummary({ decision: FAILED, latest: red, runs: [red], scores: [], clusters: [], infra: [] });
  assert.match(infraOnly, /No failure clusters\./);
  assert.ok(!infraOnly.includes('No failures.'));
});

test('the report link only for an http(s) URL', () => {
  assert.match(githubSummary(args), /\[Full Playnium report\]\(<https:\/\/github\.com\/acme\/shop\/actions\/runs\/42>\)/);
  assert.ok(!githubSummary({ ...args, reportUrl: undefined }).includes('Full Playnium report'));
  assert.ok(!githubSummary({ ...args, reportUrl: 'javascript:alert(1)' }).includes('javascript:'));
});

test('a green run says so in one line', () => {
  const green = run(9, [rec('applies tax', 'expected')]);
  const md = githubSummary({ decision: PASSED, latest: green, runs: [green], scores: [], clusters: [], infra: [] });
  assert.match(md, /No failures\./);
  assert.match(md, /No flaky tests/);
});

test('writeGithubSummary appends, and a failure to write is one warning, never a throw', () => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-summary-'));
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  try {
    const file = join(dir, 'summary.md');
    writeFileSync(file, 'before\n');
    writeGithubSummary(file, '### one\n', warn);
    assert.equal(readFileSync(file, 'utf8'), 'before\n### one\n');
    // A directory cannot be appended to.
    writeGithubSummary(dir, '### two\n', warn);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0]!, /\[playnium\] could not write the GitHub job summary/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
