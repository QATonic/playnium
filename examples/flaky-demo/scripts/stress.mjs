// eval:stress: the eval suite at --repeat-each=3 --workers=8, judged by check-eval.mjs with
// both floors × 3 (M4-S10). PLAYNIUM_EVAL_STRESS=1 makes playwright.config.ts and
// check-eval.mjs use their own outputs (playnium-report-stress/, test-results-stress/,
// .playnium/stress-history.jsonl), so a stress run never overwrites the gate's report or adds
// repeated runs to the history the flake score reads. Extra arguments go to Playwright.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPEAT = 3;
const demo = dirname(dirname(fileURLToPath(import.meta.url)));
const cli = createRequire(import.meta.url).resolve('@playwright/test/cli');
const env = { ...process.env, PLAYNIUM_EVAL_STRESS: '1' };
// One job summary per CI job: the gate's eval writes it (M4-S05); the stress run is judged by
// its exit code and check-eval.mjs, and its report is in the artifact.
delete env.GITHUB_STEP_SUMMARY;

const run = (args) => spawnSync(process.execPath, args, { cwd: demo, env, stdio: 'inherit' }).status ?? 1;

const tests = run([cli, 'test', `--repeat-each=${REPEAT}`, '--workers=8', ...process.argv.slice(2)]);
if (tests !== 0) process.exit(tests);
process.exit(run([fileURLToPath(new URL('./check-eval.mjs', import.meta.url)), `--repeat-each=${REPEAT}`]));
