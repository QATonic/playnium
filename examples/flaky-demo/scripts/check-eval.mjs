// Eval gate: reads the Playnium reporter summary and enforces the red-to-green contract.
import { readFileSync } from 'node:fs';

const summary = JSON.parse(readFileSync(new URL('../playnium-report/summary.json', import.meta.url), 'utf8'));
const { totals } = summary;

const problems = [];
if (totals.failed > 0) problems.push(`${totals.failed} unexpected failure(s) — a playnium fixture regressed or a naive test started passing`);
if (totals.passed < 24) problems.push(`expected at least 24 expected-outcome tests, saw ${totals.passed}`);

if (problems.length) {
  console.error('[eval] FAIL\n - ' + problems.join('\n - '));
  process.exit(1);
}
console.log(`[eval] PASS — ${totals.passed} expected outcomes, ${totals.failed} unexpected, ${totals.flaky} flaky`);
