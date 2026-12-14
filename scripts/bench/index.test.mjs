import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// X-S03: the runner end to end, on stub benches. A stub prints one JSON line like a real bench.
const here = dirname(fileURLToPath(import.meta.url));
const runner = join(here, 'index.mjs');

const DOC = `# Budgets
<!-- bench:table -->
| id | what | budget | measured on |
|---|---|---|---|
| P-2 | onTestEnd per test | ≤ 1 ms median | synthetic |
| P-5 | errorSignature | ≤ 50 µs per call (met by X) | corpus |
| P-10 | browser launches | 0 | eval |
<!-- /bench:table -->
`;

function run(p2Ms, args = []) {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-bench-'));
  try {
    writeFileSync(join(dir, 'performance.md'), DOC);
    writeFileSync(join(dir, 'a.mjs'), `console.log('noise before the result');\nconsole.log(JSON.stringify({ 'P-2': { time: { value: ${p2Ms}, unit: 'ms' }, detail: 'stub' } }));\n`);
    writeFileSync(join(dir, 'b.mjs'), `console.log(JSON.stringify({ 'P-5': { time: { value: 7, unit: 'µs' } } }));\n`);
    writeFileSync(join(dir, 'benches.json'), JSON.stringify([
      { name: 'a', cwd: dir, args: ['a.mjs'], ids: ['P-2'] },
      { name: 'b', cwd: dir, args: ['b.mjs'], ids: ['P-5'] },
    ]));
    const out = join(dir, 'bench-results.json');
    const env = { ...process.env };
    delete env.GITHUB_STEP_SUMMARY;
    const res = spawnSync(process.execPath, [runner, '--doc', join(dir, 'performance.md'), '--benches', join(dir, 'benches.json'), '--out', out, ...args], { encoding: 'utf8', env, timeout: 60_000 });
    return { res, results: existsSync(out) ? JSON.parse(readFileSync(out, 'utf8')) : undefined };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('within budget: the table is printed, results are written, --check exits 0', () => {
  const { res, results } = run(0.4, ['--check']);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.match(res.stdout, /\| P-2 \| onTestEnd per test \| 0\.4 ms \(stub\) \| ≤ 1 ms median \| within budget \|/);
  assert.match(res.stdout, /\| P-5 \| errorSignature \| 7 µs \| .* \| within budget \|/);
  assert.match(res.stdout, /\| P-10 \| .* \| enforced by the eval \|/);
  assert.deepEqual(results.rows.map((r) => [r.id, r.status]), [['P-2', 'pass'], ['P-5', 'pass'], ['P-10', 'eval']]);
  assert.equal(typeof results.env.node, 'string');
});

test('over budget: --check exits 1, without --check the table still says so and exits 0', () => {
  const checked = run(3, ['--check']);
  assert.equal(checked.res.status, 1, checked.res.stdout + checked.res.stderr);
  assert.match(checked.res.stdout, /\| P-2 \| .* \| over budget \|/);
  assert.match(checked.res.stderr, /P-2 .*over budget/);
  const plain = run(3);
  assert.equal(plain.res.status, 0);
});

test('--only runs only the benches for those ids; the rest are not run, and --check passes', () => {
  const { res, results } = run(0.4, ['--only', 'P-2', '--check']);
  assert.equal(res.status, 0, res.stdout + res.stderr);
  assert.deepEqual(results.rows.map((r) => [r.id, r.status]), [['P-2', 'pass'], ['P-5', 'skipped'], ['P-10', 'eval']]);
});

test('a bench that crashes fails the run, with its output', () => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-bench-'));
  try {
    writeFileSync(join(dir, 'performance.md'), DOC);
    writeFileSync(join(dir, 'boom.mjs'), `console.error('it broke'); process.exit(3);\n`);
    writeFileSync(join(dir, 'benches.json'), JSON.stringify([{ name: 'boom', cwd: dir, args: ['boom.mjs'], ids: ['P-2', 'P-5'] }]));
    const res = spawnSync(process.execPath, [runner, '--doc', join(dir, 'performance.md'), '--benches', join(dir, 'benches.json'), '--out', join(dir, 'r.json')], { encoding: 'utf8', timeout: 60_000 });
    assert.equal(res.status, 2);
    assert.match(res.stderr, /bench boom failed.*\n[\s\S]*it broke/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('--only with an id the table does not have is a usage error, not a silent pass', () => {
  const { res } = run(0.4, ['--only', 'P2', '--check']);
  assert.equal(res.status, 2);
  assert.match(res.stderr, /--only: no budget P2/);
});
