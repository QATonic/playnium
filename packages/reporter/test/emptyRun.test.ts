import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { summary } from '../src/analyze.js';
import { decide, decisionText, type DecisionArgs } from '../src/decision.js';
import PlayniumReporter from '../src/index.js';
import type { Outcome, RunRecord, TestRecord } from '../src/types.js';
import { FAKE_JWT } from './fakes.js';

// M4-S14: a run in which no test ran has no pass rate, not 100%.
const totals = (t: Partial<RunRecord['totals']>): RunRecord['totals'] => ({ passed: 0, failed: 0, flaky: 0, skipped: 0, ...t });
const run = (t: Partial<RunRecord['totals']>, i = 0): RunRecord => ({ runId: `r${i}`, startedAt: '2026-12-28T00:00:00.000Z', durationMs: 1, totals: totals(t), tests: [] });
const rate = (t: Partial<RunRecord['totals']>) => summary([run(t)]).passRates[0];

test('pass rate: null when no test ran, unchanged otherwise', () => {
  assert.equal(rate({}), null);
  assert.equal(rate({ skipped: 3 }), null);
  assert.equal(rate({ failed: 2 }), 0);
  assert.equal(rate({ quarantined: 2 }), 0);
  assert.equal(rate({ passed: 2, skipped: 1 }), 100);
  assert.equal(rate({ passed: 1, flaky: 1, failed: 1, quarantined: 1 }), 50);
});

test('the decision says no test ran, for a passed or failed run only', () => {
  const rec = (outcome: Outcome): TestRecord => ({ id: 'a', title: 'a', file: 'a.spec.ts', project: 'p', outcome, attempts: [], durationMs: 1, errorSignature: null, errorHead: null });
  const text = (args: Partial<DecisionArgs>) => decisionText(decide({ status: 'failed', gate: true, quarantined: new Map(), tests: [], failOnFlakyTests: false, globalErrors: 0, didNotRun: 0, vetoed: new Map(), unawaited: 0, unawaitedPolicy: 'warn', ...args }));
  assert.equal(text({ status: 'passed' }), 'Run passed and no test ran');
  assert.equal(text({ status: 'passed', tests: [rec('skipped')] }), 'Run passed and no test ran');
  assert.equal(text({ status: 'passed', tests: [rec('skipped'), rec('expected')] }), 'Run passed');
  assert.equal(text({ globalErrors: 2 }), 'Run failed and no test ran: 2 errors outside any test');
  assert.equal(text({}), 'Run failed and no test ran: Playwright reported it as failed, and no test explains why');
  // A stopped run may have had a test in flight, which has no record.
  assert.equal(text({ status: 'interrupted' }), 'Run interrupted');
  assert.equal(text({ status: 'timedout' }), 'Run timed out');
});

async function report(errors: unknown[], history: RunRecord[] = []) {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-empty-'));
  try {
    mkdirSync(join(dir, '.playnium'));
    writeFileSync(join(dir, '.playnium', 'history.jsonl'), history.map((r) => JSON.stringify(r) + '\n').join(''));
    const reporter = new PlayniumReporter({ stdout: false });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, { allTests: () => [] } as never);
    for (const e of errors) reporter.onError(e as never);
    await reporter.onEnd({ status: 'failed', startTime: new Date(), duration: 1 } as never);
    return readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the report counts run-level errors and shows the first, redacted and escaped', async () => {
  const html = await report([{ message: `Error: <b>seed</b> ${FAKE_JWT}\nsecond line` }, { message: 'Error: later' }]);
  assert.match(html, /<h2>Errors outside any test<\/h2>\s*<p>2 errors\. The first: <code>Error: &lt;b&gt;seed&lt;\/b&gt; [^<]*<\/code>/);
  for (const absent of [FAKE_JWT, 'second line', 'Error: later']) assert.ok(!html.includes(absent), absent);
  // `throw 'text'` reaches a reporter as a value, without a message; neither is possible too.
  assert.match(await report([{ value: 'plain text' }]), /1 error\. The first: <code>plain text<\/code>/);
  assert.match(await report([{ message: 5 }]), /1 error\. The first: <code>5</);
  assert.match(await report([{}]), /<p>1 error\.<\/p>/);
});

test('empty runs already in the history are gaps in the chart', async () => {
  const html = await report([], [run({ passed: 1 }, 1), run({}, 2), run({ failed: 1 }, 3)]);
  assert.match(html, /<div class="meta">100% · n\/a · 0% · n\/a<\/div>/);
  assert.equal((html.match(/<i class="gap" title="no test result"><\/i>/g) ?? []).length, 2);
  assert.doesNotMatch(html, /null/);
});
