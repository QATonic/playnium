// X-S03: `pnpm bench` (after `pnpm build`). Runs each bench as a child process, compares its
// results with docs/performance.md's budgets, prints a markdown table, writes
// bench-results.json. `--check` exits 1 on a budget breach; `--only P-2,P-4` runs only the
// benches those budgets need. Not part of the gate: CI runs it nightly.
import { spawnSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { arch, cpus, platform } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { check, markdown, parseBudgets } from './budgets.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

// Each bench prints progress on stderr and one JSON line of results on stdout.
const BENCHES = [
  { name: 'reporter', cwd: join(root, 'packages', 'reporter'), args: ['--import', 'tsx', 'bench/budgets.bench.ts'], ids: ['P-2', 'P-3', 'P-4', 'P-5', 'P-8'] },
  { name: 'browser', cwd: join(root, 'examples', 'flaky-demo'), args: ['--import', 'tsx', 'bench/browser.bench.ts'], ids: ['P-1', 'P-6', 'P-7'] },
];

const { values } = parseArgs({
  options: {
    check: { type: 'boolean', default: false },
    only: { type: 'string' },
    doc: { type: 'string', default: join(root, 'docs', 'performance.md') },
    out: { type: 'string', default: join(root, 'bench-results.json') },
    benches: { type: 'string' }, // a JSON list in the BENCHES shape; for the runner's own tests
  },
});

// Exit codes: 1 a budget is breached (with --check), 2 the bench itself failed or was misused.
const fail = (msg) => { console.error(`[bench] ${msg}`); process.exit(2); };
const only = values.only?.split(',').map((s) => s.trim()).filter(Boolean);
let budgets, benches;
try {
  budgets = parseBudgets(readFileSync(values.doc, 'utf8'));
  benches = values.benches ? JSON.parse(readFileSync(values.benches, 'utf8')) : BENCHES;
} catch (e) { fail(e.message); }
const unknown = only?.filter((id) => !budgets.some((b) => b.id === id)) ?? [];
if (unknown.length) fail(`--only: no budget ${unknown.join(', ')} in ${values.doc} (ids look like P-2)`);

// A bench must not act on the CI it runs in: the reporter bench's onEnd would append a job
// summary for its synthetic run, and a run id would name it.
const childEnv = { ...process.env };
for (const k of ['GITHUB_STEP_SUMMARY', 'PLAYNIUM_RUN_ID', 'PLAYNIUM_REPORT_URL']) delete childEnv[k];

const results = {};
for (const bench of benches) {
  if (only && !bench.ids.some((id) => only.includes(id))) continue;
  console.error(`[bench] ${bench.name}: ${bench.ids.join(', ')}`);
  // A fixed argv and no shell (security rule 5).
  const res = spawnSync(process.execPath, bench.args, { cwd: bench.cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: childEnv, timeout: 15 * 60_000 });
  if (res.stderr) process.stderr.write(res.stderr);
  if (res.status !== 0) {
    console.error(`[bench] bench ${bench.name} failed (${res.error?.message ?? `exit ${res.status}`})\n${res.stdout}${res.stderr}`);
    process.exit(2);
  }
  const line = res.stdout.trim().split('\n').reverse().find((l) => l.trim().startsWith('{'));
  if (!line) {
    console.error(`[bench] bench ${bench.name} failed: printed no JSON result\n${res.stdout}`);
    process.exit(2);
  }
  try { Object.assign(results, JSON.parse(line)); } catch (e) { fail(`bench ${bench.name} printed invalid JSON: ${e.message}`); }
}

let rows;
try { rows = check(budgets, results, { only }); } catch (e) { fail(e.message); }
const table = markdown(rows);
process.stdout.write(table);

const env = { node: process.version, platform: platform(), arch: arch(), cpu: cpus()[0]?.model ?? 'unknown', ci: Boolean(process.env.CI) };
writeFileSync(values.out, JSON.stringify({ generatedAt: new Date().toISOString(), env, rows, results }, null, 2) + '\n');
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### Playnium benchmarks\n\n${env.platform} ${env.arch}, ${env.cpu}, Node ${env.node}\n\n${table}\n`);

const bad = rows.filter((r) => r.status === 'fail' || r.status === 'missing');
for (const r of bad) console.error(`[bench] ${r.id} ${r.metric ?? ''} ${r.value === undefined ? '' : `${r.value} ${r.unit}`}: ${r.status === 'fail' ? 'over budget' : 'not measured'} (${r.budget})`.replace(/\s+/g, ' '));
if (values.check && bad.length) process.exit(1);
