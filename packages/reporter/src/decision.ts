import type { FullResult } from '@playwright/test/reporter';
import { shouldPass, type GateArgs } from './quarantine.js';
import type { TestRecord } from './types.js';
import type { Veto } from './veto.js';

type RunStatus = FullResult['status'];

/** Why the run ended as it did, in the order every output lists them. */
const REASONS = [
  'unexpected_failure', 'flaky_policy', 'infrastructure_failure', 'hook_failure', 'global_error', 'incomplete_run',
  'interrupted', 'timed_out', 'unawaited_assertion', 'quarantine_applied',
] as const;
export type ReasonCode = (typeof REASONS)[number];

export interface DecisionArgs extends Omit<GateArgs, 'vetoed'> {
  /** Failures quarantine never excuses, for any failing test: `veto.ts`. */
  vetoed: ReadonlyMap<TestRecord, Veto>;
  /** Assertions nobody awaited. */
  unawaited: number;
  unawaitedPolicy: 'warn' | 'error' | 'off';
}

export interface Decision {
  /** What Playwright said the run was. */
  inputStatus: RunStatus;
  /** What it is after quarantine and the unawaited policy: what `onEnd` returns. */
  effectiveStatus: RunStatus;
  reasons: ReasonCode[];
  /** How many of each, for the text. */
  counts: Partial<Record<ReasonCode, number>>;
  /** Tests that passed on a retry: a hint for the text when a failed run has no reason. */
  flaky: number;
  /** Every test was skipped, or there was none: the run has no pass rate either (M4-S14). */
  noTestRan: boolean;
  /** What `onEnd` returns as the status; undefined leaves Playwright's. */
  override: 'passed' | 'failed' | undefined;
}

/**
 * The run's one decision (M4-S13). `onEnd` computes it before it writes anything, every output
 * renders it and the exit status comes from it, so none can say something else. Pure.
 */
export function decide(args: DecisionArgs): Decision {
  const { status, tests, quarantined, gate, vetoed } = args;
  const quarantinePasses = shouldPass(args);
  const unawaitedBreaks = args.unawaitedPolicy === 'error' && args.unawaited > 0;
  // A run quarantine passes counts as passed here: an unawaited assertion still fails it. An
  // interrupted run (Ctrl-C, exit 130) or one that already failed keeps its status.
  const override = unawaitedBreaks && (status === 'passed' || quarantinePasses) ? 'failed' : quarantinePasses ? 'passed' : undefined;
  const effectiveStatus = override ?? status;

  const counts: Decision['counts'] = {};
  const count = (code: ReasonCode, n = 1) => { if (n > 0) counts[code] = (counts[code] ?? 0) + n; };
  if (effectiveStatus === 'passed') {
    if (quarantinePasses) count('quarantine_applied', tests.filter((t) => failsRun(t, args.failOnFlakyTests)).length);
  } else {
    for (const t of tests) {
      if (!failsRun(t, args.failOnFlakyTests)) continue;
      const veto = vetoed.get(t)?.code;
      // A quarantined failure is a reason only for what its entry does not cover.
      const excused = gate && quarantined.has(t.id);
      if (!excused && t.outcome === 'flaky') count('flaky_policy');
      else if (!excused && t.category !== 'infra') count('unexpected_failure');
      // An ordinary failure with one infrastructure attempt is one failure, and `infra` in
      // summary.json does not count it; for a quarantined one that attempt is the reason.
      if (t.category === 'infra' || (excused && veto === 'infrastructure_failure')) count('infrastructure_failure');
      if (veto === 'hook_failure') count('hook_failure');
    }
    count('global_error', args.globalErrors);
    count('incomplete_run', args.didNotRun);
    if (status === 'interrupted') count('interrupted');
    if (status === 'timedout') count('timed_out');
    if (unawaitedBreaks) count('unawaited_assertion', args.unawaited);
  }
  return { inputStatus: status, effectiveStatus, reasons: REASONS.filter((r) => counts[r]), counts, flaky: tests.filter((t) => t.outcome === 'flaky').length, noTestRan: tests.every((t) => t.outcome === 'skipped'), override };
}

const failsRun = (t: TestRecord, failOnFlakyTests: boolean) => t.outcome === 'unexpected' || (failOnFlakyTests && t.outcome === 'flaky');

const HEADLINE: Record<RunStatus, string> = { passed: 'Run passed', failed: 'Run failed', interrupted: 'Run interrupted', timedout: 'Run timed out' };
const s = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const TEXT: Record<ReasonCode, (n: number) => string> = {
  unexpected_failure: (n) => `${s(n, 'test')} failed`,
  flaky_policy: (n) => `${s(n, 'flaky test')} (failOnFlakyTests)`,
  infrastructure_failure: (n) => s(n, 'infrastructure failure'),
  hook_failure: (n) => `${s(n, 'failed shared hook')}`,
  global_error: (n) => `${s(n, 'error')} outside any test`,
  incomplete_run: (n) => `${s(n, 'test')} did not run`,
  interrupted: () => '',
  timed_out: () => '',
  unawaited_assertion: (n) => `${s(n, 'assertion')} nobody awaited (unawaited: 'error')`,
  quarantine_applied: (n) => `every failure is a quarantined test (${n})`,
};

/** One line for people. Fixed words and counts only: nothing from a test, so nothing to redact or escape. */
export function decisionText(d: Decision): string {
  const why = d.reasons.map((r) => TEXT[r](d.counts[r]!)).filter(Boolean).join('; ');
  const stopped = d.effectiveStatus === 'interrupted' || d.effectiveStatus === 'timedout';
  // Not said of a stopped run: a test in flight when it stopped may have no record.
  const headline = HEADLINE[d.effectiveStatus] + (d.noTestRan && !stopped ? ' and no test ran' : '');
  // A stopped run was stopped: what else went wrong is not why.
  if (why) return `${headline}${stopped ? ';' : ':'} ${why}`;
  if (d.effectiveStatus !== 'failed') return headline;
  // Playwright 1.50 has failOnFlakyTests but does not tell reporters it is on.
  if (d.flaky) return `${headline}: no failed test explains it, but ${s(d.flaky, 'test was', 'tests were')} flaky (is failOnFlakyTests on?)`;
  return `${headline}: Playwright reported it as failed, and no test explains why`;
}

/**
 * What a report says where it has no failure cluster to show. "No failures." only when that is
 * true of the run: infrastructure and quarantined failures have no cluster either.
 */
export function noClustersText(d: Decision, tests: TestRecord[]): string {
  return d.effectiveStatus === 'passed' && !d.override && !tests.some((t) => t.outcome === 'unexpected') ? 'No failures.' : 'No failure clusters.';
}
