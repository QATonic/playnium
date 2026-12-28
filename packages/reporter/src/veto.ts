import type { TestResult } from '@playwright/test/reporter';
import { isInfraFailure } from './infra.js';
import { ANSI } from './signature.js';

/**
 * What quarantine never excuses (M4-S11). An entry says "this test is flaky"; it says nothing
 * about the machine. An attempt that failed because of it vetoes the exit-status override,
 * whatever the test's other attempts did: when in doubt the run keeps failing.
 *
 * Returns the reason as one line for a CI log, or null when quarantine may excuse the attempt.
 * `clean` bounds and redacts a message; it is applied before anything is matched or shown.
 */
export function attemptVeto(result: Pick<TestResult, 'status' | 'errors'>, clean: (message: string) => string): string | null {
  if (result.status === 'passed' || result.status === 'skipped') return null;
  // Every error, not only the first: a failed assertion can come before a crashed worker.
  for (const e of result.errors) {
    const line = oneLine(clean(e.message ?? ''));
    if (isInfraFailure(line)) return `infrastructure failure: ${short(line)}`;
  }
  return null;
}

const oneLine = (s: string) => (s.trim().split(/\r?\n/)[0] ?? '').replace(ANSI, '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
const MAX = 200;
const short = (s: string) => (s.length <= MAX ? s : `${s.slice(0, MAX)}…`);
