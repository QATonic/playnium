import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PlayniumReporter from '../src/index.js';
import { flakeScores } from '../src/analyze.js';
import { differingTests, HISTORY_SCHEMA, HistoryStore } from '../src/store.js';
import type { RunRecord, TestRecord } from '../src/types.js';

// M4-S15: the current run is the one that just ran, whatever the last history line is. A run
// repeated with its PLAYNIUM_RUN_ID is not appended, so the last line belongs to another run.
const FAIL = {
  a: "Error: expect(locator).toBeVisible() failed\n\nLocator: getByTestId('pay-a')\n",
  b: "Error: expect(locator).toHaveText(expected) failed\n\nLocator: getByTestId('total-b')\n",
};
type Results = Record<string, string | null>; // title → error message, null: passed
const A: Results = { a: FAIL.a, b: null };
const B: Results = { a: null, b: FAIL.b };
const id = (title: string) => `p::a.spec.ts::${title}`;

let dir: string;
const saved = { id: process.env.PLAYNIUM_RUN_ID, summary: process.env.GITHUB_STEP_SUMMARY };
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'playnium-replay-')); mkdirSync(join(dir, '.playnium')); });
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of [['PLAYNIUM_RUN_ID', saved.id], ['GITHUB_STEP_SUMMARY', saved.summary]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
const historyFile = () => join(dir, '.playnium', 'history.jsonl');
const lines = () => readFileSync(historyFile(), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as RunRecord);
const quarantine = (...titles: string[]) =>
  writeFileSync(join(dir, '.playnium', 'quarantine.json'), JSON.stringify(Object.fromEntries(titles.map((t) => [id(t), { since: '2026-01-01T00:00:00.000Z', reason: 'r' }]))));

async function run(runId: string, results: Results, options: object = {}) {
  process.env.PLAYNIUM_RUN_ID = runId;
  const job = join(dir, 'job.md');
  rmSync(job, { force: true });
  process.env.GITHUB_STEP_SUMMARY = job;
  const said: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void said.push(a.join(' '));
  const printed: string[] = [];
  const log = console.log;
  console.log = (...a: unknown[]) => void printed.push(a.join(' '));
  try {
    const reporter = new PlayniumReporter({ stdout: false, ...options });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, { allTests: () => [] } as never);
    for (const [title, message] of Object.entries(results)) {
      const errors = message === null ? [] : [{ message }];
      const t = {
        title, location: { file: join(dir, 'a.spec.ts'), line: 1, column: 1 }, repeatEachIndex: 0,
        parent: { project: () => ({ name: 'p', repeatEach: 1 }) }, titlePath: () => ['', 'p', 'a.spec.ts', title], outcome: () => (message === null ? 'expected' : 'unexpected'),
      };
      reporter.onTestEnd(t as never, { status: message === null ? 'passed' : 'failed', startTime: new Date(), duration: 1, attachments: [], errors, error: errors[0], steps: [] } as never);
    }
    await reporter.onEnd({ status: Object.values(results).some(Boolean) ? 'failed' : 'passed', startTime: new Date(), duration: 1 } as never);
  } finally {
    console.error = original;
    console.log = log;
  }
  const summary = JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8')) as { run: string; clusters: Array<{ head: string; locator: string | null; count: number }>; totals: Record<string, number>; quarantine: { failed: string[]; unknown: string[] } };
  return { summary, html: readFileSync(join(dir, 'playnium-report', 'index.html'), 'utf8'), job: readFileSync(job, 'utf8'), said: said.join('\n'), printed: printed.join('\n') };
}
const REPLAY = /already in the history/;
const onlyA = (r: Awaited<ReturnType<typeof run>>) => {
  assert.equal(r.summary.run, 'A');
  assert.deepEqual(r.summary.clusters.map(({ head, locator, count }) => ({ head, locator, count })), [{ head: 'Error: expect(locator).toBeVisible() failed', locator: "getByTestId('pay-a')", count: 1 }]);
  assert.equal(r.summary.totals.failed, 1);
  for (const text of [r.html, r.job]) {
    assert.match(text, /pay-a/);
    assert.doesNotMatch(text, /total-b|toHaveText/);
  }
};

test('A → B → A: everything about this run is A\'s, and the history is untouched', async () => {
  const first = await run('A', A);
  assert.doesNotMatch(first.html + first.job, REPLAY);
  await run('B', B);
  const before = readFileSync(historyFile(), 'utf8');
  const scores = flakeScores(lines());
  const r = await run('A', A, { stdout: true });
  onlyA(r);
  assert.match(r.printed, /run A is already in the history \(PLAYNIUM_RUN_ID\): not appended again/);
  assert.match(r.html, /<td>1 run<\/td>/, 'the stored copy of this run is not counted beside it');
  assert.match(r.html, REPLAY);
  assert.match(r.job, REPLAY);
  assert.equal(r.said, '', 'same results: nothing to say');
  assert.equal(readFileSync(historyFile(), 'utf8'), before);
  assert.deepEqual(flakeScores(lines()), scores);
});

test('A → A: the same report again, one line', async () => {
  await run('A', A);
  onlyA(await run('A', A));
  assert.equal(lines().length, 1);
});

test('a replayed green run after a failing one has no clusters', async () => {
  const green = { a: null, b: null };
  await run('A', green);
  await run('B', B);
  const r = await run('A', green);
  assert.deepEqual(r.summary.clusters, []);
  for (const text of [r.html, r.job]) assert.match(text, /No failures\./);
});

test('a quarantined failure of the last stored run is not this run\'s', async () => {
  quarantine('b');
  await run('A', A);
  assert.deepEqual((await run('B', B)).summary.quarantine.failed, [id('b')]);
  const r = await run('A', A);
  assert.deepEqual(r.summary.quarantine.failed, []);
  onlyA({ ...r, html: r.html.replace(/<h2>Quarantine[\s\S]*?(?=<h2>)/, '') });
});

test('the replayed run\'s own quarantined failure is this run\'s, and in no cluster', async () => {
  quarantine('a');
  await run('A', A);
  await run('B', B);
  const r = await run('A', A);
  assert.deepEqual(r.summary.quarantine.failed, [id('a')]);
  assert.deepEqual(r.summary.clusters, []);
});

test('the replayed run is older than what the report reads: still only its own failure', async () => {
  quarantine('gone');
  await run('A', { ...A, gone: FAIL.a });
  for (let i = 0; i < 12; i++) await run(`B${i}`, B, { window: 2 });
  const r = await run('A', { ...A, gone: FAIL.a }, { window: 2 });
  onlyA(r);
  assert.deepEqual(r.summary.quarantine.failed, [id('gone')]);
  assert.deepEqual(r.summary.quarantine.unknown, [], 'it just ran');
});

test('the replayed run was pruned: it is a new line, and the report is its own', async () => {
  await run('A', A);
  for (let i = 0; i < 12; i++) await run(`B${i}`, B, { window: 2, history: { maxRuns: 11 } });
  assert.ok(!lines().some((l) => l.runId === 'A'));
  onlyA(await run('A', A, { window: 2 }));
  assert.equal(lines().at(-1)!.runId, 'A');
});

test('a line another run writes between this run\'s append and read is not the current run', async () => {
  await run('B', B);
  const other = readFileSync(historyFile(), 'utf8').replace('"runId":"B"', '"runId":"other"');
  const read = HistoryStore.prototype.read;
  HistoryStore.prototype.read = function (limit) { appendFileSync(historyFile(), other); return read.call(this, limit); };
  try {
    const r = await run('A', A);
    onlyA(r);
    assert.doesNotMatch(r.html, REPLAY);
  } finally {
    HistoryStore.prototype.read = read;
  }
  assert.deepEqual(lines().map((l) => l.runId), ['B', 'A', 'other']);
});

test('the same id with different results is said on stderr; the stored line stays', async () => {
  await run('A', A);
  const before = readFileSync(historyFile(), 'utf8');
  const r = await run('A', B);
  assert.match(r.said, /run A is already in the history with different results \(2 tests differ, first: p::a\.spec\.ts::a\)/);
  assert.equal(readFileSync(historyFile(), 'utf8'), before);
  assert.deepEqual(r.summary.clusters.map((c) => c.head), ['Error: expect(locator).toHaveText(expected) failed']);
  // A test that is only in one of the two counts too.
  assert.match((await run('A', { ...A, c: null })).said, /1 test differs, first: p::a\.spec\.ts::c/);
});

test('an old passing run replayed last does not make a quarantined test ready to release', async () => {
  quarantine('a');
  const pass = { a: null };
  await run('A', pass);
  await run('F', { a: FAIL.a });
  for (let i = 0; i < 9; i++) await run(`P${i}`, pass);
  const r = await run('A', pass);
  assert.deepEqual((r.summary.quarantine as unknown as { readyToRelease: string[] }).readyToRelease, []);
});

test('a stored line that is not a real run, or from a newer reporter, is not compared and costs no report', async () => {
  for (let i = 0; i < 10; i++) await run(`B${i}`, B);
  const recent = readFileSync(historyFile(), 'utf8');
  for (const stored of [{ runId: 'A', tests: {} }, { runId: 'A', tests: [null] }, { runId: 'A' }, { runId: 'A', schema: HISTORY_SCHEMA + 1, tests: [] }]) {
    // Older than the 10 runs the report reads, where only the lookup by id meets it.
    writeFileSync(historyFile(), JSON.stringify(stored) + '\n' + recent);
    const r = await run('A', A, { window: 2 });
    onlyA(r);
    assert.equal(r.said, '', JSON.stringify(stored));
  }
});

test('a stored test id cannot start a log line of its own', async () => {
  const evil = 'x\n::error::forged \u001b[31m';
  await run('A', { [evil]: null });
  const r = await run('A', { [evil]: FAIL.a });
  assert.match(r.said, /1 test differs, first: p::a\.spec\.ts::x/);
  assert.equal(r.said.split('\n').length, 1);
  assert.doesNotMatch(r.said, /\u001b/);
});

test('differingTests: outcome, error signature and repetition count; durations and attempts do not', () => {
  const rec = (extra: Partial<TestRecord> = {}): TestRecord => ({ id: 't', title: 't', file: 'a', project: 'p', outcome: 'unexpected', attempts: ['failed'], durationMs: 1, errorSignature: 's', errorHead: 'h', ...extra });
  const of = (...tests: TestRecord[]) => ({ tests }) as unknown as RunRecord;
  assert.deepEqual(differingTests(of(rec()), of(rec({ durationMs: 9, attempts: ['failed', 'failed'] }))), []);
  assert.deepEqual(differingTests(of(rec()), of(rec({ errorSignature: 'other' }))), ['t']);
  const [pass, fail] = [rec({ outcome: 'expected', errorSignature: null }), rec()];
  assert.deepEqual(differingTests(of({ ...pass, repeatEachIndex: 0 }, { ...fail, repeatEachIndex: 1 }), of({ ...fail, repeatEachIndex: 0 }, { ...fail, repeatEachIndex: 1 })), ['t'], 'only the first repetition differs');
});
