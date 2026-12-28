import type { FailureCluster, FlakeScore, RunRecord, TestRecord } from './types.js';

/**
 * Flake score = (runs where the test retried-to-pass, or flipped outcome against its previous
 * run of the same commit with both runs clean) / runs seen, over the last `window` runs.
 * A flip across commits is a regression or a fix; one next to uncommitted changes is an edit
 * loop; neither says the test is flaky (M4-S08). Infrastructure failures (`category: 'infra'`)
 * are skipped entirely: not a flip, not a run seen, not in the trend. A test that fails every
 * time is broken, not flaky; a test that passes every time is healthy. Both score 0.
 * `--repeat-each` repetitions in one run are samples of one test: a pass/fail mix among them
 * is one flaky event, and the run is one run seen (M4-S10).
 */
export function flakeScores(runs: RunRecord[], window = 20): FlakeScore[] {
  const recent = runs.slice(-window);
  const byId = new Map<string, { meta: TestRecord; history: Array<{ t: TestRecord; run: RunRecord }> }>();

  for (const run of recent) {
    for (const t of samplesOf(run)) {
      const e = byId.get(t.id) ?? { meta: t, history: [] };
      e.history.push({ t, run });
      e.meta = t;
      byId.set(t.id, e);
    }
  }

  const scores: FlakeScore[] = [];
  for (const [id, { meta, history }] of byId) {
    let flakyEvents = 0;
    let prev: { t: TestRecord; run: RunRecord } | undefined;
    for (const cur of history) {
      const retriedToPass = cur.t.outcome === 'flaky';
      // A retry-to-pass ended green: comparing it as a failure would count one retry twice
      // (✓~✓). A skipped run says nothing either way, so it does not break the chain (✓·✗).
      const flipped = !!prev && cur.t.outcome !== 'skipped'
        && passed(prev.t) !== passed(cur.t)
        && sameCleanCommit(prev.run, cur.run);
      if (retriedToPass || flipped) flakyEvents++;
      if (cur.t.outcome !== 'skipped') prev = cur;
    }
    const trend = history.map(({ t }) => (t.outcome === 'expected' ? '✓' : t.outcome === 'flaky' ? '~' : t.outcome === 'skipped' ? '·' : '✗')).join('');
    scores.push({ id, title: meta.title, file: meta.file, project: meta.project, score: history.length ? flakyEvents / history.length : 0, trend, runsSeen: history.length });
  }
  return scores.sort((a, b) => b.score - a.score || b.runsSeen - a.runsSeen);
}

const passed = (t: TestRecord) => t.outcome === 'expected' || t.outcome === 'flaky';

/**
 * One record per test for a run, infra left out. The `--repeat-each` repetitions of a test
 * (same id, M4-S10) are samples of one test in one run: a pass and a fail among them is a
 * flaky event, read like a retry-to-pass ('flaky', which ends green for the flip chain).
 */
function samplesOf(run: RunRecord): TestRecord[] {
  // Most runs do not repeat: one record per id already, nothing to fold.
  if (!run.tests.some((t) => t.repeatEachIndex !== undefined)) return run.tests.filter((t) => t.category !== 'infra');
  const byId = new Map<string, TestRecord[]>();
  for (const t of run.tests) {
    if (t.category === 'infra') continue;
    const list = byId.get(t.id);
    if (list) list.push(t);
    else byId.set(t.id, [t]);
  }
  const out: TestRecord[] = [];
  for (const list of byId.values()) {
    if (list.length === 1) { out.push(list[0]!); continue; }
    const ran = list.filter((t) => t.outcome !== 'skipped');
    const outcome: TestRecord['outcome'] = ran.length === 0 ? 'skipped'
      : ran.some((t) => t.outcome === 'flaky') || (ran.some(passed) && ran.some((t) => !passed(t))) ? 'flaky'
      : ran.every(passed) ? 'expected' : 'unexpected';
    out.push({ ...list[list.length - 1]!, outcome });
  }
  return out;
}

/** Both runs built from the same known commit, with no uncommitted changes in either. */
function sameCleanCommit(a: RunRecord, b: RunRecord): boolean {
  return !!a.git?.sha && a.git.sha === b.git?.sha && a.git.dirty === false && b.git.dirty === false;
}

/** The latest run's infrastructure failures: shown in their own report section, never clustered. */
export function infraFailures(run: RunRecord | undefined): TestRecord[] {
  return run ? run.tests.filter((t) => t.category === 'infra') : [];
}

/** Group failures in the latest run by normalized signature, enriched with history. */
export function failureClusters(runs: RunRecord[], window = 20): FailureCluster[] {
  const latest = runs[runs.length - 1];
  if (!latest) return [];
  const recent = runs.slice(-window);
  const clusters = new Map<string, FailureCluster>();

  for (const t of latest.tests) {
    if (!t.errorSignature || t.outcome !== 'unexpected' || t.category === 'infra') continue;
    const c = clusters.get(t.errorSignature) ?? { signature: t.errorSignature, head: t.errorHead ?? t.errorSignature, count: 0, tests: [], runs: [] };
    // `count` is failures (each failing repetition counts); `tests` lists each test once.
    c.count++;
    if (!c.tests.some((x) => x.id === t.id)) c.tests.push({ id: t.id, title: t.title, file: t.file });
    clusters.set(t.errorSignature, c);
  }
  for (const c of clusters.values()) {
    c.runs = recent.filter((r) => r.tests.some((t) => t.outcome === 'unexpected' && t.category !== 'infra' && t.errorSignature === c.signature)).map((r) => r.runId).reverse();
  }
  return [...clusters.values()].sort((a, b) => b.count - a.count);
}

export function summary(runs: RunRecord[]) {
  const latest = runs[runs.length - 1];
  const scores = flakeScores(runs);
  const flakyNow = scores.filter((s) => s.score > 0).length;
  // null: no test has a result, only skips or nothing at all (M4-S14). 100 would raise the trend on exactly the runs that were broken.
  const passRates = runs.slice(-20).map((r): number | null => {
    // Quarantined failures are still failures of the suite (M4-S02): only the gate excuses them.
    const total = r.totals.passed + r.totals.failed + (r.totals.quarantined ?? 0) + r.totals.flaky;
    return total ? Math.round(((r.totals.passed + r.totals.flaky) / total) * 100) : null;
  });
  return { latest, flakyNow, passRates, runsSeen: runs.length };
}
