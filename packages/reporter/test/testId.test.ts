import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import PlayniumReporter from '../src/index.js';
import { flakeScores } from '../src/analyze.js';
import { parseQuarantine } from '../src/quarantine.js';
import { HistoryStore } from '../src/store.js';
import { portableId } from '../src/testId.js';
import type { Outcome, RunRecord, TestRecord } from '../src/types.js';

// M4-S17: one id on every OS. Before, the file part had the platform's separator, so a test on
// Windows and the same test on Linux were two tests. Nothing here depends on the machine: a
// file name with a backslash in it stands in for a Windows path when these run on Linux.
const OLD = 'p::tests\\pay\\a.spec.ts::pays';
const NEW = 'p::tests/pay/a.spec.ts::pays';
const FAIL = 'Error: expect(received).toBe(expected)';
const entry = (reason = 'r') => ({ since: '2026-01-01T00:00:00.000Z', reason });

let dir: string;
const saved = { id: process.env.PLAYNIUM_RUN_ID, summary: process.env.GITHUB_STEP_SUMMARY };
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'playnium-testid-'));
  mkdirSync(join(dir, '.playnium'));
  delete process.env.PLAYNIUM_RUN_ID;
  delete process.env.GITHUB_STEP_SUMMARY;
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const [k, v] of [['PLAYNIUM_RUN_ID', saved.id], ['GITHUB_STEP_SUMMARY', saved.summary]] as const) {
    if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
});
const historyFile = () => join(dir, '.playnium', 'history.jsonl');
const quarantineFile = () => join(dir, '.playnium', 'quarantine.json');
const lines = () => readFileSync(historyFile(), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as RunRecord);
const read = (path: string) => readFileSync(join(dir, 'playnium-report', path), 'utf8');

let n = 0;
const old = (outcome: Outcome, over: Partial<TestRecord> = {}): RunRecord => ({
  runId: `old-${n++}`, startedAt: '2026-06-01T00:00:00.000Z', durationMs: 1, schema: 1, git: { sha: 'abc', dirty: false },
  totals: { passed: 0, failed: 0, flaky: 0, skipped: 0 },
  tests: [{
    id: OLD, title: 'pays', file: 'tests\\pay\\a.spec.ts', project: 'p', outcome, attempts: outcome === 'flaky' ? ['failed', 'passed'] : ['passed'],
    durationMs: 1, errorSignature: null, errorHead: null, ...over,
  }],
});
const history = (...runs: RunRecord[]) => writeFileSync(historyFile(), runs.map((r) => JSON.stringify(r) + '\n').join(''));

async function run({ title = 'pays', project = 'p', error = null as string | null } = {}) {
  const said: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void said.push(a.join(' '));
  try {
    const reporter = new PlayniumReporter({ stdout: false });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, { allTests: () => [] } as never);
    const errors = error === null ? [] : [{ message: error }];
    reporter.onTestEnd({
      title, location: { file: join(dir, 'tests\\pay\\a.spec.ts'), line: 1, column: 1 }, repeatEachIndex: 0,
      parent: { project: () => ({ name: project, repeatEach: 1 }) }, titlePath: () => ['', project, 'a.spec.ts', title], outcome: () => (error === null ? 'expected' : 'unexpected'),
    } as never, { status: error === null ? 'passed' : 'failed', startTime: new Date(), duration: 1, attachments: [], errors, error: errors[0], steps: [] } as never);
    const status = await reporter.onEnd({ status: error === null ? 'passed' : 'failed', startTime: new Date(), duration: 1 } as never);
    return { status: status?.status, said: said.join('\n') };
  } finally {
    console.error = original;
  }
}

test('portableId: only the file part changes; a backslash in a title or a project name stays', () => {
  for (const [id, want] of [
    [OLD, NEW],
    [NEW, NEW],
    ['::tests\\a.spec.ts::no project', '::tests/a.spec.ts::no project'],
    ['p::..\\shared\\a.test.mjs::t', 'p::../shared/a.test.mjs::t'],
    ['p::tests/a.spec.ts::path C:\\dir\\b.spec.ts::x\\y.ts', 'p::tests/a.spec.ts::path C:\\dir\\b.spec.ts::x\\y.ts'],
    ['win\\p::tests\\a.spec.ts::t', 'win\\p::tests/a.spec.ts::t'],
    ['a::b\\c::tests\\a.spec.ts::t', 'a::b\\c::tests/a.spec.ts::t'],
    ['p::tests\\a.feature::t', 'p::tests/a.feature::t'],
    ['a::b\\c::tests\\a.feature::t', 'a::b\\c::tests\\a.feature::t'], // cannot tell which part is the file
    ['a::b\\c::tests\\a.feature::x\\y.ts', 'a::b\\c::tests\\a.feature::x\\y.ts'], // the last part is a title
    ['x\\y.ts::z::tests\\a.ts::t', 'x\\y.ts::z::tests/a.ts::t'], // the first part is a project
    ['not an id\\x.ts', 'not an id\\x.ts'],
  ] as const) assert.equal(portableId(id), want, id);
});

test('a run records id and file with /, in history and for the report', async () => {
  await run({ title: 'reads C:\\tmp', project: 'win\\p', error: FAIL });
  const [t] = lines()[0]!.tests;
  assert.equal(t!.id, 'win\\p::tests/pay/a.spec.ts::reads C:\\tmp');
  assert.equal(t!.file, 'tests/pay/a.spec.ts');
  assert.match(read('index.html'), /tests\/pay\/a\.spec\.ts/);
  assert.doesNotMatch(read('index.html'), /tests\\pay/);
});

test('history: an old Windows line and a new one are one test, with one score and one trend', () => {
  history(old('flaky'), old('expected', { id: NEW, file: 'tests/pay/a.spec.ts' }));
  const runs = new HistoryStore(historyFile()).read();
  assert.deepEqual(runs.map((r) => [r.tests[0]!.id, r.tests[0]!.file]), [[NEW, 'tests/pay/a.spec.ts'], [NEW, 'tests/pay/a.spec.ts']]);
  const scores = flakeScores(runs, 20);
  assert.equal(scores.length, 1);
  assert.deepEqual([scores[0]!.id, scores[0]!.runsSeen, scores[0]!.score], [NEW, 2, 0.5]);
});

test('history: the record\'s own project and file say what the file part is, whatever the names look like', () => {
  history(old('expected', { id: 'a::b\\c.ts::tests\\x.feature::t\\u', project: 'a::b\\c.ts', file: 'tests\\x.feature' }));
  assert.equal(new HistoryStore(historyFile()).read()[0]!.tests[0]!.id, 'a::b\\c.ts::tests/x.feature::t\\u');
  history(old('expected', { id: 'edited by hand' }));
  assert.equal(new HistoryStore(historyFile()).read()[0]!.tests[0]!.id, 'edited by hand');
});

test('history: a line whose tests are not records is read as before', () => {
  const bad = [{ ...old('expected'), tests: undefined }, { ...old('expected'), tests: 'x' }, { ...old('expected'), tests: [null, 7, {}, { id: 1, file: 2 }] }] as unknown as RunRecord[];
  history(...bad);
  assert.deepEqual(new HistoryStore(historyFile()).read(), JSON.parse(JSON.stringify(bad)));
});

test('history is not rewritten: the old line keeps its bytes', async () => {
  history(old('expected'));
  const before = readFileSync(historyFile(), 'utf8');
  await run();
  assert.ok(readFileSync(historyFile(), 'utf8').startsWith(before));
});

for (const [form, id] of [['old Windows', OLD], ['/', NEW]] as const) {
  test(`quarantine: an entry in the ${form} form excuses the test`, async () => {
    writeFileSync(quarantineFile(), JSON.stringify({ [id]: entry() }));
    history(...Array.from({ length: 3 }, () => old('expected')));
    const { status } = await run({ error: FAIL });
    assert.equal(status, 'passed');
    const summary = JSON.parse(read('summary.json'));
    assert.equal(summary.totals.quarantined, 1);
    assert.deepEqual(summary.quarantine.failed, [NEW]);
    assert.deepEqual(summary.quarantine.unknown, []);
    assert.match(read('index.html'), /✓✓✓✗/); // one trend across both forms
  });
}

test('quarantine: both forms of one test are one entry, and the / form wins in either order', () => {
  for (const keys of [[OLD, NEW], [NEW, OLD]]) {
    const { entries, error } = parseQuarantine(JSON.stringify(Object.fromEntries(keys.map((k) => [k, entry(k)]))));
    assert.equal(error, undefined);
    assert.deepEqual([...entries], [[NEW, entry(NEW)]]);
  }
});

test('quarantine: a malformed entry still rejects the file when the other form of it is fine', () => {
  const { entries, error } = parseQuarantine(JSON.stringify({ [NEW]: entry(), [OLD]: { reason: 'no since' } }));
  assert.equal(entries.size, 0);
  assert.match(error ?? '', /since/);
  assert.ok(error!.includes(JSON.stringify(OLD)), 'names the key as the file has it');
});

test('a replay of a run stored with old Windows ids has the same results', async () => {
  const stored = old('expected');
  history(stored);
  process.env.PLAYNIUM_RUN_ID = stored.runId;
  const { said } = await run();
  assert.doesNotMatch(said, /different results/);
});

test('the report prints the add command for a flaky test in a folder, old Windows lines included', async () => {
  history(...Array.from({ length: 6 }, () => old('flaky')));
  await run();
  assert.match(read('index.html'), /quarantine add &quot;p::tests\/pay\/a\.spec\.ts::pays&quot;/);
});

const pkg = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cli = (...args: string[]) => spawnSync(process.execPath, ['--import', 'tsx', join(pkg, 'src', 'cli.ts'), 'quarantine', ...args, '--dir', dir], { cwd: pkg, encoding: 'utf8' });

test('cli: add and remove take either form; the file is saved with /', () => {
  history(old('expected'));
  const added = cli('add', OLD, '--reason', 'flakes');
  assert.equal(added.status, 0, added.stderr);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(quarantineFile(), 'utf8'))), [NEW]);
  const again = cli('add', NEW, '--reason', 'flakes');
  assert.equal(again.status, 1);
  assert.match(again.stderr, /already quarantined/);
  assert.equal(cli('remove', OLD).status, 0);
  writeFileSync(quarantineFile(), JSON.stringify({ [OLD]: entry(), 'p::tests\\b.spec.ts::other': entry() }));
  assert.equal(cli('remove', NEW).status, 0);
  assert.deepEqual(Object.keys(JSON.parse(readFileSync(quarantineFile(), 'utf8'))), ['p::tests/b.spec.ts::other']);
  assert.ok(existsSync(quarantineFile()));
});
