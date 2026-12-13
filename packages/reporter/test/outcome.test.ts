import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combinedOutcome } from '../src/outcome.js';

// M4-S01: one test from two blobs (a re-run shard job). The latest run in time decides,
// except that a pass after an earlier failure is a flake (human decision).
test('a single run keeps its own outcome', () => {
  for (const o of ['expected', 'unexpected', 'flaky', 'skipped'] as const) assert.equal(combinedOutcome([{ start: 1, outcome: o }]), o);
});

test('failed, then passed on a re-run: flaky, in either replay order', () => {
  assert.equal(combinedOutcome([{ start: 1, outcome: 'unexpected' }, { start: 2, outcome: 'expected' }]), 'flaky');
  assert.equal(combinedOutcome([{ start: 2, outcome: 'expected' }, { start: 1, outcome: 'unexpected' }]), 'flaky');
  assert.equal(combinedOutcome([{ start: 1, outcome: 'flaky' }, { start: 2, outcome: 'expected' }]), 'flaky');
});

test('passed, then failed on a re-run: the failure stands', () => {
  assert.equal(combinedOutcome([{ start: 2, outcome: 'unexpected' }, { start: 1, outcome: 'expected' }]), 'unexpected');
});

test('passed twice: expected; skipped last: skipped', () => {
  assert.equal(combinedOutcome([{ start: 1, outcome: 'expected' }, { start: 2, outcome: 'expected' }]), 'expected');
  assert.equal(combinedOutcome([{ start: 1, outcome: 'unexpected' }, { start: 2, outcome: 'skipped' }]), 'skipped');
});
