// Eval gate: enforces the red-to-green contract.
//  1. The Playnium reporter's summary: no unexpected outcome, and at least MIN_PASSED
//     expected ones.
//  2. Playwright's JSON report: every failure of a case that declares the error it must fail
//     with (annotation `eval:expected-error`, see naive.spec.ts) matches that pattern. A
//     test.fail() case passes on any failure; this is what tells the pain point apart from a
//     broken scenario.
//  3. .playnium/auth is empty after the run: the auth session never touches disk (M1-S16).
import { existsSync, readdirSync, readFileSync } from 'node:fs';

const MIN_PASSED = 105;
const MIN_REASON_CHECKS = 14; // one per naive case, plus the api-only guard; raise it when you add one

// `--repeat-each=N` (eval:stress): each repetition is its own record in the Playnium summary
// (M4-S10) and its own result in Playwright's report, so both floors scale with N. Any other
// argument, `--repeat-each 3` included, is refused: a floor silently left at × 1 passes.
let REPEAT = 1;
for (const arg of process.argv.slice(2)) {
  const m = /^--repeat-each=([1-9]\d*)$/.exec(arg);
  if (!m) {
    console.error(`[eval] FAIL\n - unknown argument ${JSON.stringify(arg)}: the only one is --repeat-each=<positive integer>`);
    process.exit(1);
  }
  REPEAT = Number(m[1]);
}
// scripts/stress.mjs sets this; playwright.config.ts then writes to the stress outputs.
const stress = process.env.PLAYNIUM_EVAL_STRESS === '1';
const minPassed = MIN_PASSED * REPEAT;
const minReasonChecks = MIN_REASON_CHECKS * REPEAT;

const summary = JSON.parse(readFileSync(new URL(stress ? '../playnium-report-stress/summary.json' : '../playnium-report/summary.json', import.meta.url), 'utf8'));
const { totals } = summary;

const problems = [];
if (totals.failed > 0) problems.push(`${totals.failed} unexpected failure(s) — a playnium fixture regressed or a naive test started passing`);
if (totals.passed < minPassed) problems.push(`expected at least ${minPassed} expected-outcome tests${REPEAT > 1 ? ` (${MIN_PASSED} × ${REPEAT} repetitions)` : ''}, saw ${totals.passed}`);

const report = JSON.parse(readFileSync(new URL(stress ? '../test-results-stress/eval-report.json' : '../test-results/eval-report.json', import.meta.url), 'utf8'));
const ANSI = /\u001b\[[0-9;]*m/g;
const specs = [];
const walk = (suite) => { for (const s of suite.specs ?? []) specs.push(s); for (const c of suite.suites ?? []) walk(c); };
for (const s of report.suites ?? []) walk(s);

let checked = 0;
for (const spec of specs) {
  for (const t of spec.tests) {
    const declared = (t.annotations ?? []).find((a) => a.type === 'eval:expected-error');
    if (!declared) continue;
    const pattern = new RegExp(declared.description);
    for (const r of t.results) {
      if (r.status === 'passed' || r.status === 'skipped') continue; // a passing naive case is already an unexpected outcome above
      checked++;
      const message = (r.error?.message ?? r.errors?.[0]?.message ?? '').replace(ANSI, '');
      if (!pattern.test(message)) {
        problems.push(`[${t.projectName}] "${spec.title}" failed for the wrong reason: expected /${declared.description}/, got: ${message.split('\n')[0] || '(no error message)'}`);
      }
    }
  }
}
if (checked < minReasonChecks) problems.push(`expected at least ${minReasonChecks} failure-reason checks, ran ${checked}`);

// 3. The auth session stays in memory (M1-S16, docs/security.md T-5): after the whole run,
//    teardowns and every worker included, nothing may sit under .playnium/auth.
const authDir = new URL('../.playnium/auth/', import.meta.url);
const authFiles = existsSync(authDir) ? readdirSync(authDir) : [];
if (authFiles.length) {
  problems.push(`.playnium/auth must stay empty (the auth session is never written to disk), found: ${authFiles.join(', ')}. ` +
    'If these are left from a build before M1-S16, they hold live cookies: delete the folder.');
}

if (problems.length) {
  console.error('[eval] FAIL\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log(`[eval] PASS${REPEAT > 1 ? ` (--repeat-each=${REPEAT})` : ''} — ${totals.passed} expected outcomes, ${totals.failed} unexpected, ${totals.flaky} flaky; ${checked} naive failures matched their declared reason`);
