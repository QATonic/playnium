import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PlayniumReporter from '../src/index.js';
import { UnawaitedSteps } from '../src/unawaited.js';

// M1-S07: an `expect` step that began and had not ended when its test ended was not awaited.
type Step = { category: string; title: string; location?: { file: string; line: number; column: number }; parent?: Step };
const step = (title: string, line?: number, parent?: Step, category = 'expect'): Step =>
  ({ category, title, ...(line ? { location: { file: '/repo/tests/a.spec.ts', line, column: 3 } } : {}), ...(parent ? { parent } : {}) });

test('open expect steps at test end are unawaited; the outermost only; ended ones and other categories are not', () => {
  const steps = new UnawaitedSteps();
  const result = {};
  const poll = step('Expect "poll toBe"', 4);
  const inner = step('Expect "toBe"', undefined, poll);
  const awaited = step('Expect "toBeVisible"', 7);
  const action = step('Click', 9, undefined, 'pw:api');
  for (const s of [poll, inner, awaited, action]) steps.begin(result, s as never);
  steps.end(result, awaited as never);
  // Inner poll attempts stay open with it; only the assertion the test wrote is listed.
  assert.deepEqual(steps.take(result, '/repo'), [{ assertion: 'Expect "poll toBe"', location: 'tests/a.spec.ts:4' }]);
  assert.deepEqual(steps.take(result, '/repo'), [], 'take() forgets the attempt');
});

test('an open step with no location is listed with an unknown line', () => {
  const steps = new UnawaitedSteps();
  const result = {};
  steps.begin(result, step('Expect "toPass"') as never);
  assert.deepEqual(steps.take(result, '/repo'), [{ assertion: 'Expect "toPass"', location: 'unknown' }]);
});

// The reporter end to end, on fake Playwright objects.
function fakeTest(title: string, dir: string) {
  const project = { name: 'p', repeatEach: 1 };
  return {
    title, location: { file: join(dir, 'tests', 'a.spec.ts'), line: 1, column: 1 }, repeatEachIndex: 0,
    parent: { project: () => project }, titlePath: () => ['', 'p', 'tests/a.spec.ts', title], outcome: () => 'expected',
  };
}
const fakeResult = (status = 'passed') => ({ status, startTime: new Date(), duration: 5, attachments: [], errors: [], steps: [] });

async function run(options: Record<string, unknown>, scenario: (r: PlayniumReporter, dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-unawaited-'));
  try {
    const reporter = new PlayniumReporter({ stdout: false, outputDir: join(dir, 'report'), historyFile: join(dir, 'history.jsonl'), ...options });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, {} as never);
    scenario(reporter, dir);
    const end = await reporter.onEnd({ status: 'passed', startTime: new Date(), duration: 10 } as never);
    const summary = JSON.parse(readFileSync(join(dir, 'report', 'summary.json'), 'utf8'));
    const html = readFileSync(join(dir, 'report', 'index.html'), 'utf8');
    const history = readFileSync(join(dir, 'history.jsonl'), 'utf8');
    return { end, summary, html, history };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function unawaitedTest(r: PlayniumReporter, dir: string, title = 'poll not awaited', status = 'passed') {
  const t = fakeTest(title, dir); const res = fakeResult(status);
  r.onStepBegin(t as never, res as never, { category: 'expect', title: 'Expect "poll toBe"', location: { file: join(dir, 'tests', 'a.spec.ts'), line: 4, column: 3 } } as never);
  r.onTestEnd(t as never, res as never);
}

test('default warn: listed in summary.json and the HTML report, the run keeps its status, history keeps none of it', async () => {
  const { end, summary, html, history } = await run({}, (r, d) => unawaitedTest(r, d));
  assert.equal(end, undefined);
  assert.deepEqual(summary.unawaited, [{ test: 'poll not awaited', file: 'tests/a.spec.ts', project: 'p', assertion: 'Expect "poll toBe"', location: 'tests/a.spec.ts:4' }]);
  assert.match(html, /Assertions nobody awaited/);
  assert.match(html, /tests\/a\.spec\.ts:4/);
  assert.doesNotMatch(history, /unawaited/);
});

test("'error' fails the run; 'off' records nothing", async () => {
  const strict = await run({ unawaited: 'error' }, (r, d) => unawaitedTest(r, d));
  assert.deepEqual(strict.end, { status: 'failed' });
  const off = await run({ unawaited: 'off' }, (r, d) => unawaitedTest(r, d));
  assert.equal(off.end, undefined);
  assert.deepEqual(off.summary.unawaited, []);
  assert.doesNotMatch(off.html, /Assertions nobody awaited/);
});

test("a timed-out or interrupted attempt's open steps were cut off, not unawaited; nothing listed means no section", async () => {
  const { end, summary, html } = await run({ unawaited: 'error' }, (r, d) => { unawaitedTest(r, d, 'a', 'timedOut'); unawaitedTest(r, d, 'b', 'interrupted'); });
  assert.equal(end, undefined);
  assert.deepEqual(summary.unawaited, []);
  assert.doesNotMatch(html, /Assertions nobody awaited/);
});

// Cold review: Playwright itself leaves awaited assertions running in a failed attempt (a
// throw before the await, an outer toPass cut off, a crashed worker). Only a passed attempt's
// open steps say "nobody awaited this": the silent pass the feature is for.
function attempt(r: PlayniumReporter, dir: string, status: string, line: number, title = 'Expect "poll toBe"') {
  const t = fakeTest('retried', dir); const res = fakeResult(status);
  r.onStepBegin(t as never, res as never, { category: 'expect', title, location: { file: join(dir, 'tests', 'a.spec.ts'), line, column: 3 } } as never);
  r.onTestEnd(t as never, res as never);
}

test('a failed attempt is never listed; the passed retry after it is', async () => {
  const { summary } = await run({}, (r, d) => { attempt(r, d, 'failed', 4); attempt(r, d, 'passed', 6); });
  assert.deepEqual(summary.unawaited.map((u: { location: string }) => u.location), ['tests/a.spec.ts:6']);
  const failedOnly = await run({ unawaited: 'error' }, (r, d) => attempt(r, d, 'failed', 4));
  assert.deepEqual(failedOnly.summary.unawaited, []);
  assert.equal(failedOnly.end, undefined);
});

test("'error' only turns a passed run into a failed one: an interrupted run stays interrupted", async () => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-unawaited-'));
  try {
    const reporter = new PlayniumReporter({ stdout: false, outputDir: join(dir, 'report'), historyFile: join(dir, 'history.jsonl'), unawaited: 'error' });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, {} as never);
    unawaitedTest(reporter, dir);
    assert.equal(await reporter.onEnd({ status: 'interrupted', startTime: new Date(), duration: 10 } as never), undefined);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a custom message as the title is redacted, cleaned of control characters, capped, and escaped in HTML', async () => {
  const long = `<b>secret</b> Bearer abc123DEF456ghi789\u001b[31m ${'x'.repeat(400)}`;
  const { summary, html } = await run({}, (r, d) => attempt(r, d, 'passed', 4, long));
  const shown: string = summary.unawaited[0].assertion;
  assert.ok(!shown.includes('abc123DEF456ghi789'), shown);
  assert.ok(!/[\u0000-\u001f]/.test(shown));
  assert.ok(shown.length <= 201, String(shown.length));
  assert.ok(html.includes('&lt;b&gt;secret'));
  assert.equal(summary.unawaited[0].project, 'p');
});
