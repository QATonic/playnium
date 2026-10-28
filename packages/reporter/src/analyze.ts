import type { FailureCluster, FlakeScore, RunRecord, TestRecord } from './types.js';

/**
 * Flake score = (runs where the test retried-to-pass OR flipped outcome vs. the
 * previous run) / runsSeen, over the last `window` runs. A test that fails every
 * time is broken, not flaky; a test that passes every time is healthy. Both score 0.
 */
export function flakeScores(runs: RunRecord[], window = 20): FlakeScore[] {
  const recent = runs.slice(-window);
  const byId = new Map<string, { meta: TestRecord; history: TestRecord[] }>();

  for (const run of recent) {
    for (const t of run.tests) {
      const e = byId.get(t.id) ?? { meta: t, history: [] };
      e.history.push(t);
      e.meta = t;
      byId.set(t.id, e);
    }
  }

  const scores: FlakeScore[] = [];
  for (const [id, { meta, history }] of byId) {
    let flakyEvents = 0;
    let prev: TestRecord | undefined;
    for (const t of history) {
      const retriedToPass = t.outcome === 'flaky';
      const flipped = prev && prev.outcome !== 'skipped' && t.outcome !== 'skipped' && (prev.outcome === 'expected') !== (t.outcome === 'expected');
      if (retriedToPass || flipped) flakyEvents++;
      prev = t;
    }
    const trend = history.map((t) => (t.outcome === 'expected' ? '✓' : t.outcome === 'flaky' ? '~' : t.outcome === 'skipped' ? '·' : '✗')).join('');
    scores.push({ id, title: meta.title, file: meta.file, project: meta.project, score: history.length ? flakyEvents / history.length : 0, trend, runsSeen: history.length });
  }
  return scores.sort((a, b) => b.score - a.score || b.runsSeen - a.runsSeen);
}

/** Group failures in the latest run by normalized signature, enriched with history. */
export function failureClusters(runs: RunRecord[], window = 20): FailureCluster[] {
  const latest = runs[runs.length - 1];
  if (!latest) return [];
  const recent = runs.slice(-window);
  const clusters = new Map<string, FailureCluster>();

  for (const t of latest.tests) {
    if (!t.errorSignature || t.outcome !== 'unexpected') continue;
    const c = clusters.get(t.errorSignature) ?? { signature: t.errorSignature, head: t.errorHead ?? t.errorSignature, count: 0, tests: [], runs: [] };
    c.count++;
    c.tests.push({ id: t.id, title: t.title, file: t.file });
    clusters.set(t.errorSignature, c);
  }
  for (const c of clusters.values()) {
    c.runs = recent.filter((r) => r.tests.some((t) => t.outcome === 'unexpected' && t.errorSignature === c.signature)).map((r) => r.runId).reverse();
  }
  return [...clusters.values()].sort((a, b) => b.count - a.count);
}

export function summary(runs: RunRecord[]) {
  const latest = runs[runs.length - 1];
  const scores = flakeScores(runs);
  const flakyNow = scores.filter((s) => s.score > 0).length;
  const passRates = runs.slice(-20).map((r) => {
    const total = r.totals.passed + r.totals.failed + r.totals.flaky;
    return total ? Math.round(((r.totals.passed + r.totals.flaky) / total) * 100) : 100;
  });
  return { latest, flakyNow, passRates, runsSeen: runs.length };
}
