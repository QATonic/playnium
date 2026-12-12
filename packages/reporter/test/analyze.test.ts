import { test } from 'node:test';
import assert from 'node:assert/strict';
import { failureClusters, flakeScores } from '../src/analyze.js';
import type { Outcome, RunRecord, TestRecord } from '../src/types.js';

// M4-S08: a flip is a flaky event only between two clean runs of the same commit; a
// retry-to-pass always is; infrastructure failures never count.

const rec = (outcome: Outcome, extra: Partial<TestRecord> = {}): TestRecord => ({
  id: 'p::a.spec.ts::t', title: 't', file: 'a.spec.ts', project: 'p', outcome,
  attempts: outcome === 'flaky' ? ['failed', 'passed'] : [outcome === 'expected' ? 'passed' : 'failed'],
  durationMs: 1, errorSignature: outcome === 'unexpected' ? 'boom' : null, errorHead: outcome === 'unexpected' ? 'boom' : null,
  ...extra,
});
let n = 0;
const run = (git: RunRecord['git'], ...tests: TestRecord[]): RunRecord => ({
  runId: `r${n++}`, startedAt: '2026-12-08T00:00:00.000Z', durationMs: 1, git,
  totals: { passed: 0, failed: 0, flaky: 0, skipped: 0 }, tests,
});
const clean = (sha: string) => ({ sha, dirty: false });
const only = (runs: RunRecord[]) => {
  const scores = flakeScores(runs);
  assert.equal(scores.length, 1);
  return scores[0]!;
};

test('a flip between two clean runs of the same commit counts', () => {
  const s = only([run(clean('abc'), rec('expected')), run(clean('abc'), rec('unexpected'))]);
  assert.equal(s.score, 1 / 2);
});

test('a flip across commits does not count: that is a regression or a fix', () => {
  assert.equal(only([run(clean('abc'), rec('expected')), run(clean('def'), rec('unexpected'))]).score, 0);
  assert.equal(only([run(clean('def'), rec('unexpected')), run(clean('ghi'), rec('expected'))]).score, 0);
});

test('a flip next to a dirty run does not count, either side', () => {
  assert.equal(only([run({ sha: 'abc', dirty: true }, rec('expected')), run(clean('abc'), rec('unexpected'))]).score, 0);
  assert.equal(only([run(clean('abc'), rec('expected')), run({ sha: 'abc', dirty: true }, rec('unexpected'))]).score, 0);
});

test('unknown sha or unknown cleanliness is not "same and clean"', () => {
  assert.equal(only([run(undefined, rec('expected')), run(undefined, rec('unexpected'))]).score, 0);
  // History written before M4-S08 has no `dirty`.
  assert.equal(only([run({ sha: 'abc' }, rec('expected')), run({ sha: 'abc' }, rec('unexpected'))]).score, 0);
});

test('a retry-to-pass counts regardless of commit or cleanliness', () => {
  assert.equal(only([run({ sha: 'abc', dirty: true }, rec('flaky'))]).score, 1);
  assert.equal(only([run(undefined, rec('expected')), run(clean('def'), rec('flaky'))]).score, 1 / 2);
});

test('a retry-to-pass is one event, not also a flip on either side', () => {
  const s = only([run(clean('abc'), rec('expected')), run(clean('abc'), rec('flaky')), run(clean('abc'), rec('expected'))]);
  assert.equal(s.score, 1 / 3);
  // From a failure to a retry-to-pass: the run is one event, however it is reached.
  assert.equal(only([run(clean('abc'), rec('unexpected')), run(clean('abc'), rec('flaky'))]).score, 1 / 2);
});

test('a skipped run in between does not hide a flip', () => {
  const s = only([run(clean('abc'), rec('expected')), run(clean('abc'), rec('skipped')), run(clean('abc'), rec('unexpected'))]);
  assert.equal(s.score, 1 / 3);
  assert.equal(s.trend, '✓·✗');
});

test('infra failures are skipped: they are neither flips nor runs seen', () => {
  const s = only([run(clean('abc'), rec('expected')), run(clean('abc'), rec('unexpected', { category: 'infra' })), run(clean('abc'), rec('expected'))]);
  assert.equal(s.score, 0);
  assert.equal(s.runsSeen, 2);
  assert.equal(s.trend, '✓✓');
});

test('scenario: [all-infra run, green run] → 0 flaky (the 2026-11-30 "22 flaky" report)', () => {
  const ids = Array.from({ length: 22 }, (_, i) => `t${i}`);
  const broken = run(clean('abc'), ...ids.map((id) => rec('unexpected', { id, title: id, category: 'infra', errorHead: "browserType.launch: Executable doesn't exist at /x/chrome" })));
  const green = run(clean('abc'), ...ids.map((id) => rec('expected', { id, title: id })));
  const scores = flakeScores([broken, green]);
  assert.equal(scores.filter((s) => s.score > 0).length, 0);
  assert.ok(scores.every((s) => s.runsSeen === 1));
});

test('a test seen only in infra runs has no score at all', () => {
  assert.deepEqual(flakeScores([run(clean('abc'), rec('unexpected', { category: 'infra' }))]), []);
});

test('clusters leave infra failures out, in the latest run and in "seen in"', () => {
  const infra = rec('unexpected', { id: 'p::a::i', errorSignature: 'launch', errorHead: 'launch', category: 'infra' });
  const app = rec('unexpected', { id: 'p::a::x', errorSignature: 'boom', errorHead: 'boom' });
  const clusters = failureClusters([run(clean('abc'), { ...app, category: 'infra' }), run(clean('abc'), infra, app)]);
  assert.deepEqual(clusters.map((c) => [c.signature, c.count, c.runs.length]), [['boom', 1, 1]]);
});

// M4-S10: under --repeat-each every repetition is its own record with the same id. Within one
// run they are extra samples of one test: a pass/fail mix is one flaky event, and the run is
// one run seen, not three.

const rep = (i: number, outcome: Outcome) => rec(outcome, { repeatEachIndex: i });

test('repetitions: a mixed run is one flaky event for that test id, and one run seen', () => {
  const s = only([run(clean('a'), rep(0, 'unexpected'), rep(1, 'expected'), rep(2, 'expected'))]);
  assert.equal(s.runsSeen, 1);
  assert.equal(s.score, 1);
  assert.equal(s.trend, '~');
});

test('repetitions: all passing or all failing in a run is not flaky', () => {
  assert.equal(only([run(clean('a'), rep(0, 'expected'), rep(1, 'expected'))]).score, 0);
  assert.equal(only([run(clean('a'), rep(0, 'unexpected'), rep(1, 'unexpected'))]).score, 0);
});

test('repetitions: a mixed run ends green for the flip chain, like a retry-to-pass', () => {
  // ✓ then ~ then ✓ on one clean commit: the mixed run is the only event (no flips around it).
  const s = only([run(clean('a'), rec('expected')), run(clean('a'), rep(0, 'unexpected'), rep(1, 'expected')), run(clean('a'), rec('expected'))]);
  assert.equal(s.score, 1 / 3);
});

test('repetitions: infra repetitions are left out; the rest still decide the run', () => {
  const s = only([run(clean('a'), rep(0, 'unexpected'), rep(1, 'unexpected'), rec('unexpected', { repeatEachIndex: 2, category: 'infra' }))]);
  assert.equal(s.score, 0);
  assert.equal(s.runsSeen, 1);
});

test('repetitions: each failing repetition counts in its cluster; the test is listed once', () => {
  const [c] = failureClusters([run(clean('a'), rep(0, 'unexpected'), rep(1, 'unexpected'), rep(2, 'expected'))]);
  assert.equal(c!.count, 2);
  assert.equal(c!.tests.length, 1);
});

test('repetitions: a retry-to-pass next to a failing repetition is still one flaky event', () => {
  const s = only([run(clean('a'), rep(0, 'flaky'), rep(1, 'unexpected'))]);
  assert.equal(s.score, 1);
  assert.equal(s.trend, '~');
});

test('repetitions: skipped repetitions say nothing; all skipped is a skipped run', () => {
  assert.equal(only([run(clean('a'), rep(0, 'skipped'), rep(1, 'skipped'))]).trend, '·');
  const s = only([run(clean('a'), rep(0, 'skipped'), rep(1, 'unexpected'))]);
  assert.equal(s.trend, '✗');
  assert.equal(s.score, 0);
});

test('repetitions: a mixed run counts on a dirty tree too, unlike a flip between runs', () => {
  assert.equal(only([run({ sha: 'a', dirty: true }, rep(0, 'unexpected'), rep(1, 'expected'))]).score, 1);
  assert.equal(only([run({ sha: 'a', dirty: true }, rec('unexpected')), run({ sha: 'a', dirty: true }, rec('expected'))]).score, 0);
});
