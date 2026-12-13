import type { TestStep } from '@playwright/test/reporter';
import { relative, sep } from 'node:path';

/**
 * M1-S07: assertions nobody awaited. Playwright reports every assertion as a step
 * (`category: 'expect'`) with the test's own location. An unawaited `expect.poll` or `toPass`
 * is still running when its test ends: its step began and has not ended by `onTestEnd`.
 * Awaited assertions end first, in a test that passed. A failed attempt can leave awaited
 * ones running (a throw before the `await`, an outer `toPass` cut off), so only passed attempts
 * are read; `Promise.race`/`Promise.any` can still leave an awaited loser running. Works for any `expect`, Playwright's own included, and costs
 * the test nothing: nothing in the test process is wrapped.
 */
export interface UnawaitedAssertion {
  /** The step's title, e.g. `Expect "poll toBe"` (redacted: a custom message becomes the title). */
  assertion: string;
  /** `file:line`, relative to the config folder and `/`-separated; `unknown` without a location. */
  location: string;
}

// A custom expect message becomes the step title: one line, no control characters (stdout
// in CI reads them as log commands), and bounded like error text.
const MAX_TITLE = 200;
function shortTitle(title: string): string {
  const line = title.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  return line.length <= MAX_TITLE ? line : `${line.slice(0, MAX_TITLE)}…`;
}

export class UnawaitedSteps {
  // Keyed by the attempt's TestResult; dropped by take() at the attempt's end.
  private readonly open = new WeakMap<object, Set<TestStep>>();

  begin(result: object, step: TestStep): void {
    if (step.category !== 'expect') return;
    let steps = this.open.get(result);
    if (!steps) this.open.set(result, (steps = new Set()));
    steps.add(step);
  }

  end(result: object, step: TestStep): void {
    if (step.category === 'expect') this.open.get(result)?.delete(step);
  }

  /** The attempt's open assertions, outermost only (a poll's inner tries stay open with it). Forgets the attempt. */
  take(result: object, rootDir: string, redact: (text: string) => string = (t) => t): UnawaitedAssertion[] {
    const steps = this.open.get(result);
    this.open.delete(result);
    if (!steps) return [];
    const out: UnawaitedAssertion[] = [];
    for (const step of steps) {
      let nested = false;
      for (let p = step.parent; p; p = p.parent) if (steps.has(p)) { nested = true; break; }
      if (nested) continue;
      const loc = step.location;
      out.push({ assertion: shortTitle(redact(step.title)), location: loc ? `${relative(rootDir, loc.file).split(sep).join('/')}:${loc.line}` : 'unknown' });
    }
    return out;
  }
}
