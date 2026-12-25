// X-S03: performance.md's budget table is the source of truth. These pure functions read it,
// turn each budget cell into numeric limits, and compare bench results against them.

/** Budgets the eval asserts on every gate run; the bench does not measure them again. */
export const EVAL_ENFORCED = ['P-9', 'P-10', 'P-11'];

const UNITS = {
  µs: { metric: 'time', factor: 0.001 }, // to ms
  ms: { metric: 'time', factor: 1 },
  s: { metric: 'time', factor: 1000 },
  B: { metric: 'size', factor: 1 }, // to bytes
  KB: { metric: 'size', factor: 1000 },
  MB: { metric: 'size', factor: 1_000_000 },
};

/** The rows between `<!-- bench:table -->` and `<!-- /bench:table -->`: `{ id, what, budget, on }`. */
export function parseBudgets(markdownText) {
  const text = markdownText.replace(/\r\n/g, '\n');
  const start = text.indexOf('<!-- bench:table -->');
  const end = text.indexOf('<!-- /bench:table -->');
  if (start < 0 || end < start) throw new Error('performance.md has no <!-- bench:table --> … <!-- /bench:table --> block');
  const rows = [];
  for (const line of text.slice(start, end).split('\n')) {
    const cells = line.split('|').slice(1, -1).map((c) => c.trim());
    if (cells.length < 4 || !/^P-\d+$/.test(cells[0])) continue; // header, separator, prose
    rows.push({ id: cells[0], what: cells[1], budget: cells[2], on: cells[3] });
  }
  return rows;
}

/** The budget cell without its notes: everything before the first `(`. */
export const budgetText = (budget) => budget.split('(')[0].trim();

/**
 * Every `≤ <number> <unit>` in the cell, before any note in parentheses. The statistic the
 * cell names (median, per call) is the bench's to honour: each bench reports that statistic. `quietMs` + n is
 * resolved from `ctx.quietMs`. Returns `[{ metric: 'time' | 'size', max, unit }]`.
 */
export function limits(budget, ctx = {}) {
  const out = [];
  const re = /≤\s*(`quietMs`\s*\+\s*)?(\d[\d,]*(?:\.\d+)?)\s*(µs|ms|s|MB|KB|B)(?![A-Za-z])/gu;
  for (const m of budgetText(budget).matchAll(re)) {
    let max = Number(m[2].replace(/,/g, ''));
    if (m[1]) {
      if (typeof ctx.quietMs !== 'number') throw new Error(`budget "${budget}" needs quietMs, which no bench reported`);
      max += ctx.quietMs;
    }
    out.push({ metric: UNITS[m[3]].metric, max, unit: m[3] });
  }
  return out;
}

/** A value in `from` units, expressed in `to` units of the same metric. */
function convert(value, from, to) {
  if (!UNITS[from] || UNITS[from].metric !== UNITS[to].metric) throw new Error(`cannot compare ${from} with ${to}`);
  return (value * UNITS[from].factor) / UNITS[to].factor;
}

const round = (n) => Number(n.toPrecision(3));

/**
 * One row per limit: `{ id, what, budget, metric, value, unit, max, status, detail }`, where
 * status is pass | fail | missing | skipped (left out by `only`) | eval. Values are in the
 * budget's own unit.
 */
export function check(budgets, results, { only } = {}) {
  const ctx = Object.assign({}, ...Object.values(results).map((r) => r?.ctx ?? {}));
  const rows = [];
  for (const b of budgets) {
    const base = { id: b.id, what: b.what, budget: budgetText(b.budget) };
    if (EVAL_ENFORCED.includes(b.id)) { rows.push({ ...base, status: 'eval' }); continue; }
    if (only && !only.includes(b.id)) { rows.push({ ...base, status: 'skipped' }); continue; }
    const result = results[b.id];
    const ls = result ? limits(b.budget, ctx) : [];
    if (!result || !ls.length) { rows.push({ ...base, status: 'missing' }); continue; }
    for (const l of ls) {
      const got = result[l.metric];
      // null is how NaN survives JSON: a value that is not a number was not measured.
      if (!got || typeof got.value !== 'number' || !Number.isFinite(got.value)) { rows.push({ ...base, metric: l.metric, max: l.max, unit: l.unit, status: 'missing' }); continue; }
      const value = round(convert(got.value, got.unit, l.unit));
      rows.push({ ...base, metric: l.metric, value, unit: l.unit, max: l.max, pass: value <= l.max, status: value <= l.max ? 'pass' : 'fail', detail: result.detail });
    }
  }
  return rows;
}

const VERDICT = { pass: 'within budget', fail: 'over budget', missing: 'not measured', skipped: 'not run (--only)', eval: 'enforced by the eval' };
const cell = (s) => String(s).replace(/\|/g, '\\|');

/** The rows as a markdown table, for a PR description or a CI job summary. */
export function markdown(rows) {
  const lines = ['| id | what | measured | budget | result |', '|---|---|---|---|---|'];
  for (const r of rows) {
    const measured = r.value === undefined ? '—' : `${r.value} ${r.unit}${r.detail ? ` (${r.detail})` : ''}`;
    lines.push(`| ${r.id} | ${cell(r.what)} | ${cell(measured)} | ${cell(r.budget)} | ${VERDICT[r.status]} |`);
  }
  return lines.join('\n') + '\n';
}
