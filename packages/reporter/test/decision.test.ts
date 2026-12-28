import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decide, decisionText, noClustersText, type DecisionArgs, type ReasonCode } from '../src/decision.js';
import type { Outcome, TestRecord } from '../src/types.js';
import type { Veto } from '../src/veto.js';

// M4-S13: one decision per run. Every output renders it and `onEnd` returns it.
const rec = (id: string, outcome: Outcome, extra: Partial<TestRecord> = {}): TestRecord => ({ id, title: id, file: 'a.spec.ts', project: 'p', outcome, attempts: [], durationMs: 1, errorSignature: null, errorHead: null, ...extra });
const Q = 'known flaky';
const passing = rec('ok', 'expected');
const quarantinedFailure = rec(Q, 'unexpected');
const failure = rec('new', 'unexpected');
const infra = rec('browser', 'unexpected', { category: 'infra' });
const flakyInfra = rec('f', 'flaky');
const HOOK: Veto = { code: 'hook_failure', text: 'shared hook failed: afterAll hook' };
const INFRA: Veto = { code: 'infrastructure_failure', text: 'infrastructure failure: x' };

const base: DecisionArgs = {
  status: 'failed', gate: true, quarantined: new Map([[Q, { since: '2026-12-01T00:00:00.000Z', reason: 'r' }]]), tests: [passing],
  failOnFlakyTests: false, globalErrors: 0, didNotRun: 0, vetoed: new Map(), unawaited: 0, unawaitedPolicy: 'warn',
};
type Case = [name: string, args: Partial<DecisionArgs>, effective: string, reasons: ReasonCode[]];
const cases: Case[] = [
  ['passed, nothing wrong', { status: 'passed' }, 'passed', []],
  ['an ordinary failure', { tests: [failure] }, 'failed', ['unexpected_failure']],
  ['only quarantined failures', { tests: [passing, quarantinedFailure] }, 'passed', ['quarantine_applied']],
  ['only quarantined failures, gate off', { tests: [quarantinedFailure], gate: false }, 'failed', ['unexpected_failure']],
  ['quarantined and ordinary failures', { tests: [quarantinedFailure, failure] }, 'failed', ['unexpected_failure']],
  ['an infrastructure failure', { tests: [infra] }, 'failed', ['infrastructure_failure']],
  ['a quarantined test with an infrastructure attempt', { tests: [quarantinedFailure], vetoed: new Map([[quarantinedFailure, INFRA]]) }, 'failed', ['infrastructure_failure']],
  ['a quarantined test with a failed shared hook', { tests: [quarantinedFailure], vetoed: new Map([[quarantinedFailure, HOOK]]) }, 'failed', ['hook_failure']],
  ['an ordinary test with a failed shared hook', { tests: [failure], vetoed: new Map([[failure, HOOK]]) }, 'failed', ['unexpected_failure', 'hook_failure']],
  ['a flaky test, default policy', { status: 'passed', tests: [rec('f', 'flaky')] }, 'passed', []],
  ['a flaky test, failOnFlakyTests', { tests: [rec('f', 'flaky')], failOnFlakyTests: true }, 'failed', ['flaky_policy']],
  ['a quarantined flaky test, failOnFlakyTests', { tests: [rec(Q, 'flaky')], failOnFlakyTests: true }, 'passed', ['quarantine_applied']],
  ['a flaky test whose first attempt was infrastructure is no reason by default', { tests: [failure, flakyInfra], vetoed: new Map([[flakyInfra, INFRA]]) }, 'failed', ['unexpected_failure']],
  // One test, one reason: `infra` in summary.json does not count this test either.
  ['an ordinary failure whose retry was infrastructure', { tests: [failure], vetoed: new Map([[failure, INFRA]]) }, 'failed', ['unexpected_failure']],
  ['timed out before every test ran', { status: 'timedout', didNotRun: 2 }, 'timedout', ['incomplete_run', 'timed_out']],
  ['an error outside any test', { globalErrors: 1 }, 'failed', ['global_error']],
  ['a quarantined failure and an error outside any test', { tests: [quarantinedFailure], globalErrors: 1 }, 'failed', ['global_error']],
  ['a quarantined failure that stopped other tests', { tests: [quarantinedFailure], didNotRun: 2 }, 'failed', ['incomplete_run']],
  ['interrupted keeps its status', { status: 'interrupted', tests: [quarantinedFailure] }, 'interrupted', ['interrupted']],
  ['timed out keeps its status', { status: 'timedout', tests: [quarantinedFailure] }, 'timedout', ['timed_out']],
  ['interrupted with an unawaited assertion keeps its status', { status: 'interrupted', unawaited: 1, unawaitedPolicy: 'error' }, 'interrupted', ['interrupted', 'unawaited_assertion']],
  ['an unawaited assertion, warn', { status: 'passed', unawaited: 1 }, 'passed', []],
  ['an unawaited assertion, error', { status: 'passed', unawaited: 1, unawaitedPolicy: 'error' }, 'failed', ['unawaited_assertion']],
  ['an unawaited assertion, off', { status: 'passed', unawaited: 1, unawaitedPolicy: 'off' }, 'passed', []],
  ['quarantined failures and an unawaited assertion: never excused', { tests: [quarantinedFailure], unawaited: 1, unawaitedPolicy: 'error' }, 'failed', ['unawaited_assertion']],
  ['failed, and nothing the reporter saw explains it', {}, 'failed', []],
  ['everything at once, in a fixed order', { tests: [failure, infra, rec('f', 'flaky'), quarantinedFailure], vetoed: new Map([[quarantinedFailure, HOOK]]), failOnFlakyTests: true, globalErrors: 1, didNotRun: 1, unawaited: 1, unawaitedPolicy: 'error' }, 'failed',
    ['unexpected_failure', 'flaky_policy', 'infrastructure_failure', 'hook_failure', 'global_error', 'incomplete_run', 'unawaited_assertion']],
];
for (const [name, args, effective, reasons] of cases) {
  test(`decide: ${name}`, () => {
    const d = decide({ ...base, ...args });
    assert.equal(d.effectiveStatus, effective);
    assert.deepEqual(d.reasons, reasons);
    assert.equal(d.inputStatus, args.status ?? 'failed');
    // Every status but passed says so, and only passed says passed.
    assert.equal(/^Run passed/.test(decisionText(d)), effective === 'passed', decisionText(d));
  });
}

test('"No failures." only for a passed run that had none, excused ones included', () => {
  const text = (args: Partial<DecisionArgs>) => { const all = { ...base, ...args }; return noClustersText(decide(all), all.tests); };
  assert.equal(text({ status: 'passed' }), 'No failures.');
  assert.equal(text({ tests: [quarantinedFailure] }), 'No failure clusters.');
  assert.equal(text({ tests: [rec(Q, 'flaky')], failOnFlakyTests: true }), 'No failure clusters.');
  assert.equal(text({ status: 'passed', unawaited: 1, unawaitedPolicy: 'error' }), 'No failure clusters.');
  assert.equal(text({ tests: [infra] }), 'No failure clusters.');
});

test('a failed run with only flaky tests says so: Playwright 1.50 does not tell reporters about failOnFlakyTests', () => {
  const d = decide({ ...base, tests: [passing, rec('f', 'flaky')] });
  assert.deepEqual(d.reasons, []);
  assert.equal(decisionText(d), 'Run failed: no failed test explains it, but 1 test was flaky (is failOnFlakyTests on?)');
});

test('the status override: only when Playnium changes the outcome', () => {
  const override = (args: Partial<DecisionArgs>) => decide({ ...base, ...args }).override;
  assert.equal(override({ tests: [failure] }), undefined);
  assert.equal(override({ status: 'passed' }), undefined);
  assert.equal(override({ status: 'interrupted', unawaited: 1, unawaitedPolicy: 'error' }), undefined);
  assert.equal(override({ tests: [quarantinedFailure] }), 'passed');
  assert.equal(override({ status: 'passed', unawaited: 1, unawaitedPolicy: 'error' }), 'failed');
});

test('the text counts each reason', () => {
  assert.equal(decisionText(decide({ ...base, tests: [failure, rec('b', 'unexpected'), infra] })), 'Run failed: 2 tests failed; 1 infrastructure failure');
  assert.equal(decisionText(decide({ ...base, status: 'passed' })), 'Run passed');
  assert.equal(decisionText(decide({ ...base, status: 'interrupted' })), 'Run interrupted');
  assert.equal(decisionText(decide({ ...base, status: 'timedout', tests: [failure] })), 'Run timed out; 1 test failed');
  assert.equal(decisionText(decide({ ...base })), 'Run failed: Playwright reported it as failed, and no test explains why');
  assert.equal(decisionText(decide({ ...base, tests: [quarantinedFailure] })), 'Run passed: every failure is a quarantined test (1)');
});
