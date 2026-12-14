import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVAL_ENFORCED, check, limits, markdown, parseBudgets } from './budgets.mjs';

// X-S03: the budgets come from docs/performance.md's table, so the doc stays the source.
const here = dirname(fileURLToPath(import.meta.url));
const doc = readFileSync(join(here, '..', '..', 'docs', 'performance.md'), 'utf8');

test('parseBudgets reads every row of the real performance.md table, in order', () => {
  const rows = parseBudgets(doc);
  assert.deepEqual(rows.map((r) => r.id), ['P-1', 'P-2', 'P-3', 'P-4', 'P-5', 'P-6', 'P-7', 'P-8', 'P-9', 'P-10', 'P-11']);
  assert.match(rows[0].what, /init-script overhead/);
  assert.match(rows[3].on, /generated file/);
});

test('parseBudgets refuses a document without the marked table', () => {
  assert.throws(() => parseBudgets('# no table here\n'), /bench:table/);
});

test('limits reads each budget shape the table uses, ignoring notes in parentheses', () => {
  const by = Object.fromEntries(parseBudgets(doc).map((r) => [r.id, r.budget]));
  const ctx = { quietMs: 250 };
  assert.deepEqual(limits(by['P-1'], ctx), [{ metric: 'time', max: 2, unit: 'ms' }]);
  assert.deepEqual(limits(by['P-2'], ctx), [{ metric: 'time', max: 1, unit: 'ms' }]);
  assert.deepEqual(limits(by['P-3'], ctx), [{ metric: 'time', max: 2000, unit: 'ms' }, { metric: 'size', max: 2, unit: 'MB' }]);
  assert.deepEqual(limits(by['P-4'], ctx), [{ metric: 'time', max: 100, unit: 'ms' }], 'the "(met by …)" note is not a limit');
  assert.deepEqual(limits(by['P-5'], ctx), [{ metric: 'time', max: 50, unit: 'µs' }]);
  assert.deepEqual(limits(by['P-6'], ctx), [{ metric: 'time', max: 310, unit: 'ms' }], 'quietMs + 60 ms');
  assert.deepEqual(limits(by['P-7'], ctx), [{ metric: 'time', max: 30, unit: 'ms' }]);
  assert.deepEqual(limits(by['P-8'], ctx), [{ metric: 'size', max: 40, unit: 'KB' }]);
  assert.throws(() => limits('≤ `quietMs` + 60 ms', {}), /quietMs/);
});

test('eval-enforced budgets are P-9 to P-11', () => {
  assert.deepEqual(EVAL_ENFORCED, ['P-9', 'P-10', 'P-11']);
});

const budgets = [
  { id: 'P-2', what: 'onTestEnd', budget: '≤ 1 ms median', on: '' },
  { id: 'P-3', what: 'renderHtml', budget: '≤ 2,000 ms; output ≤ 2 MB', on: '' },
  { id: 'P-5', what: 'errorSignature', budget: '≤ 50 µs per call', on: '' },
  { id: 'P-9', what: 'gotoReady', budget: '≤ `quietMs` + 1,000 ms', on: '' },
];

test('check compares in the budget\'s unit, converting what the bench reports', () => {
  const rows = check(budgets, {
    'P-2': { time: { value: 0.0004, unit: 's' } }, // 0.4 ms
    'P-3': { time: { value: 2500, unit: 'ms' }, size: { value: 1_500_000, unit: 'B' } },
    'P-5': { time: { value: 0.012, unit: 'ms' } }, // 12 µs
  });
  const pick = (id, metric) => rows.find((r) => r.id === id && r.metric === metric);
  assert.deepEqual([pick('P-2', 'time').value, pick('P-2', 'time').pass], [0.4, true]);
  assert.deepEqual([pick('P-3', 'time').pass, pick('P-3', 'size').value, pick('P-3', 'size').pass], [false, 1.5, true]);
  assert.deepEqual([pick('P-5', 'time').value, pick('P-5', 'time').unit, pick('P-5', 'time').pass], [12, 'µs', true]);
  assert.equal(rows.find((r) => r.id === 'P-9').status, 'eval');
});

test('a budget with no result fails, unless --only left it out or the eval enforces it', () => {
  const rows = check(budgets, { 'P-2': { time: { value: 0.5, unit: 'ms' } } });
  assert.deepEqual(rows.filter((r) => r.status === 'missing').map((r) => r.id), ['P-3', 'P-5']);
  const only = check(budgets, { 'P-2': { time: { value: 0.5, unit: 'ms' } } }, { only: ['P-2'] });
  assert.deepEqual(only.map((r) => [r.id, r.status]), [['P-2', 'pass'], ['P-3', 'skipped'], ['P-5', 'skipped'], ['P-9', 'eval']]);
});

test('a result missing one metric of a two-limit budget is missing, not a pass', () => {
  const rows = check(budgets, { 'P-3': { time: { value: 10, unit: 'ms' } } }, { only: ['P-3'] });
  assert.deepEqual(rows.filter((r) => r.id === 'P-3').map((r) => [r.metric, r.status]), [['time', 'pass'], ['size', 'missing']]);
});

test('markdown: a header, one line per metric, the verdict in words', () => {
  const md = markdown(check(budgets, { 'P-2': { time: { value: 2, unit: 'ms' }, detail: 'p95 3 ms' } }, { only: ['P-2'] }));
  const lines = md.trim().split('\n');
  assert.match(lines[0], /^\| id \| what \| measured \| budget \| result \|/);
  assert.match(lines[1], /^\|---/);
  assert.match(md, /\| P-2 \| onTestEnd \| 2 ms \(p95 3 ms\) \| ≤ 1 ms median \| over budget \|/);
  assert.match(md, /\| P-9 \| gotoReady \| — \| ≤ `quietMs` \+ 1,000 ms \| enforced by the eval \|/);
  assert.match(md, /\| P-3 \| renderHtml \| — \| .* \| not run \(--only\) \|/);
});

test('a value that is not a finite number is missing, never a pass', () => {
  const rows = check(budgets, { 'P-2': { time: { value: null, unit: 'ms' } }, 'P-5': { time: { value: Number.NaN, unit: 'µs' } } }, { only: ['P-2', 'P-5'] });
  assert.deepEqual(rows.filter((r) => ['P-2', 'P-5'].includes(r.id)).map((r) => [r.id, r.status]), [['P-2', 'missing'], ['P-5', 'missing']]);
});
