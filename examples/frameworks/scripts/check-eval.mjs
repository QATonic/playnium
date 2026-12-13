// Eval gate for the framework pages (X-S06), read from Playwright's JSON report:
//  1. no unexpected outcome, and at least MIN_PASSED expected ones;
//  2. every failure of a naive case matches the error it declares (`eval:expected-error`).
// The same contract as examples/flaky-demo/scripts/check-eval.mjs.
import { existsSync, readFileSync } from 'node:fs';

const MIN_PASSED = 10;
const MIN_REASON_CHECKS = 3; // one per naive case; raise it when you add one

let REPEAT = 1;
for (const arg of process.argv.slice(2)) {
  const m = /^--repeat-each=([1-9]\d*)$/.exec(arg);
  if (!m) {
    console.error(`[eval:frameworks] FAIL\n - unknown argument ${JSON.stringify(arg)}: the only one is --repeat-each=<positive integer>`);
    process.exit(1);
  }
  REPEAT = Number(m[1]);
}
const stress = process.env.PLAYNIUM_EVAL_STRESS === '1';
const reportFile = new URL(stress ? '../test-results-stress/eval-report.json' : '../test-results/eval-report.json', import.meta.url);
if (!existsSync(reportFile)) {
  console.error(`[eval:frameworks] FAIL\n - no Playwright JSON report at ${reportFile.pathname}: run the suite with the config's reporters (a --reporter flag replaces them)`);
  process.exit(1);
}
const report = JSON.parse(readFileSync(reportFile, 'utf8'));
const ANSI = /\u001b\[[0-9;]*m/g;
const specs = [];
const walk = (suite) => { for (const s of suite.specs ?? []) specs.push(s); for (const c of suite.suites ?? []) walk(c); };
for (const s of report.suites ?? []) walk(s);

const problems = [];
let passed = 0;
let checked = 0;
for (const spec of specs) {
  for (const t of spec.tests) {
    if (t.status === 'expected') passed += t.results.length;
    else problems.push(`[${t.projectName}] "${spec.title}" was ${t.status}`);
    const declared = (t.annotations ?? []).find((a) => a.type === 'eval:expected-error');
    if (!declared) continue;
    const pattern = new RegExp(declared.description);
    for (const r of t.results) {
      if (r.status === 'passed' || r.status === 'skipped') continue;
      checked++;
      const message = (r.error?.message ?? r.errors?.[0]?.message ?? '').replace(ANSI, '');
      if (!pattern.test(message)) {
        problems.push(`[${t.projectName}] "${spec.title}" failed for the wrong reason: expected /${declared.description}/, got: ${message.split('\n')[0] || '(no error message)'}`);
      }
    }
  }
}
if (passed < MIN_PASSED * REPEAT) problems.push(`expected at least ${MIN_PASSED * REPEAT} expected outcomes, saw ${passed}`);
if (checked < MIN_REASON_CHECKS * REPEAT) problems.push(`expected at least ${MIN_REASON_CHECKS * REPEAT} failure-reason checks, ran ${checked}`);

if (problems.length) {
  console.error('[eval:frameworks] FAIL\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log(`[eval:frameworks] PASS${REPEAT > 1 ? ` (--repeat-each=${REPEAT})` : ''} — ${passed} expected outcomes; ${checked} naive failures matched their declared reason`);
