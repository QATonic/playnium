import type { TestResult, TestStep } from '@playwright/test/reporter';
import { isInfraFailure } from './infra.js';
import { ANSI } from './signature.js';

export interface Veto {
  code: 'infrastructure_failure' | 'hook_failure';
  /** One line for a CI log, redacted. */
  text: string;
}

/**
 * What quarantine never excuses. An entry says "this test is flaky"; it says nothing about the
 * machine (M4-S11) or about setup and cleanup other tests share (M4-S12), which Playwright
 * reports on one test of the group. An attempt that failed because of either vetoes the
 * exit-status override, whatever the test's other attempts did: when in doubt the run keeps
 * failing.
 *
 * Returns the reason, or null when quarantine may excuse the attempt.
 * `clean` bounds and redacts a text; it is applied before anything is matched or shown.
 */
export function attemptVeto(result: Pick<TestResult, 'status' | 'errors' | 'steps'>, clean: (text: string) => string): Veto | null {
  if (result.status === 'passed' || result.status === 'skipped') return null;
  // Every error, not only the first: a failed assertion can come before a crashed worker.
  for (const e of result.errors) {
    const line = oneLine(clean(e.message ?? ''));
    if (isInfraFailure(line)) return { code: 'infrastructure_failure', text: `infrastructure failure: ${short(line)}` };
  }
  const hook = failedSharedHook(result.steps);
  if (hook === null) return null;
  return { code: 'hook_failure', text: hook.named ? `shared hook failed: ${short(oneLine(clean(hook.title)))}` : `a hook or fixture Playwright does not name failed (${hook.title})` };
}

/**
 * A failed hook other tests share, from the step tree Playwright 1.50 to 1.66
 * reports: three top-level `hook` steps ("Before Hooks", "After Hooks", "Worker Cleanup"), with
 * each hook and fixture as a child. Only these belong to the test alone: `beforeEach`,
 * `afterEach` and test-scoped fixtures. "Worker Cleanup" tears down worker fixtures, so any
 * error there is shared. A hook with a title of its own (`afterAll('delete the tenant', …)`)
 * does not say what kind it is, so it counts as shared. A boxed fixture (`{ box: true }`) has no
 * step at all: only the root failed (`named: false`), and an unknown origin counts as shared.
 *
 * A worker fixture that fails in setup looks like a test fixture and is not found here. Every
 * test that needs it fails on its own, so none of them is hidden. An error with no step (an
 * unhandled rejection during worker cleanup) looks like a `throw` in the test body, which has
 * none either, so it is not found.
 */
function failedSharedHook(steps: readonly TestStep[]): { title: string; named: boolean } | null {
  for (const root of steps) {
    if (root.category !== 'hook' || !root.error) continue;
    if (root.title === 'Worker Cleanup') return { title: root.title, named: true };
    const failed = root.steps.filter((s) => s.error);
    if (failed.length === 0) return { title: root.title, named: false };
    const shared = failed.find((s) => s.category === 'hook' && s.title !== 'beforeEach hook' && s.title !== 'afterEach hook');
    if (shared) return { title: shared.title, named: true };
  }
  return null;
}

const oneLine = (s: string) => (s.trim().split(/\r?\n/)[0] ?? '').replace(ANSI, '').replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').trim();
const MAX = 200;
const short = (s: string) => (s.length <= MAX ? s : `${s.slice(0, MAX)}…`);
