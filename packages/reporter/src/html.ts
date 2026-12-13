import type { FailureCluster, FlakeScore, RunRecord, TestRecord } from './types.js';
import { signatureTarget } from './signature.js';

// Two clusters can share a headline (`expect(locator).toBeVisible() failed`) and differ only
// in the locator, which lives in the signature (M4-S03). Shown normalized, as clustered.
const locatorLine = (signature: string) => {
  const target = signatureTarget(signature);
  return target === null ? '' : `<div class="muted">locator: <code>${esc(target)}</code></div>`;
};
// `--repeat-each` runs list one row per repetition (M4-S10); counted from 1 for people.
const repetition = (t: TestRecord) => (t.repeatEachIndex === undefined ? '' : ` · repetition ${t.repeatEachIndex + 1}`);
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderHtml(args: {
  latest: RunRecord;
  runs: RunRecord[];
  scores: FlakeScore[];
  clusters: FailureCluster[];
  passRates: number[];
  /** The latest run's infrastructure failures (M4-S08). */
  infra?: TestRecord[];
}): string {
  const { latest, runs, scores, clusters, passRates } = args;
  const infra = args.infra ?? [];
  const t = latest.totals;
  const flaky = scores.filter((s) => s.score > 0).slice(0, 50);
  const failed = latest.tests.filter((x) => x.outcome === 'unexpected' && x.category !== 'infra');

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Playnium report</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#6b6b6b;--line:#e6e6e6;--ok:#1f7a3f;--bad:#b3261e;--warn:#9a6700;--card:#fafafa}
@media(prefers-color-scheme:dark){:root{--bg:#111;--fg:#eee;--muted:#9a9a9a;--line:#2a2a2a;--ok:#5fcf80;--bad:#ff7b72;--warn:#e3b341;--card:#181818}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;max-width:960px;margin-inline:auto}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}
.meta{color:var(--muted);font-size:13px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:16px 0}
.tile{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
.tile b{display:block;font-size:22px}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
code{font-family:ui-monospace,monospace;font-size:13px;word-break:break-word}
.trend{font-family:ui-monospace,monospace;letter-spacing:1px}
.bar{display:flex;gap:2px;align-items:flex-end;height:36px}.bar i{flex:1;background:var(--ok);opacity:.8;border-radius:2px 2px 0 0;min-width:4px}
.bar i.low{background:var(--bad)}
.muted{color:var(--muted)}
details summary{cursor:pointer}
</style></head><body>
<h1>Playnium report</h1>
<div class="meta">run <code>${esc(latest.runId)}</code> · ${esc(latest.startedAt)} · ${Math.round(latest.durationMs / 1000)}s${latest.git?.branch ? ` · ${esc(latest.git.branch)}` : ''}${latest.git?.sha ? ` @ <code>${esc(latest.git.sha.slice(0, 8))}</code>` : ''} · ${runs.length} run${runs.length === 1 ? '' : 's'} in history</div>

<div class="tiles">
  <div class="tile"><span class="muted">passed</span><b class="ok">${t.passed}</b></div>
  <div class="tile"><span class="muted">failed</span><b class="${t.failed ? 'bad' : ''}">${t.failed}</b></div>
  <div class="tile"><span class="muted">flaky this run</span><b class="${t.flaky ? 'warn' : ''}">${t.flaky}</b></div>
  <div class="tile"><span class="muted">flaky in history</span><b class="${flaky.length ? 'warn' : ''}">${flaky.length}</b></div>
  <div class="tile"><span class="muted">skipped</span><b>${t.skipped}</b></div>
</div>

<h2>Pass rate, last ${passRates.length} runs</h2>
<div class="bar" title="${passRates.join(', ')}">${passRates.map((p) => `<i style="height:${Math.max(4, p)}%" class="${p < 90 ? 'low' : ''}"></i>`).join('')}</div>
<div class="meta">${passRates.map((p) => p + '%').join(' · ')}</div>

<h2>Failure clusters (this run)</h2>
${clusters.length === 0 ? '<p class="muted">No failures.</p>' : `<table><tr><th>#</th><th>signature</th><th>tests</th><th>seen in</th></tr>${clusters
  .map((c) => `<tr><td>${c.count}</td><td><code>${esc(c.head)}</code>${locatorLine(c.signature)}<details><summary class="muted">tests</summary><ul>${c.tests.map((x) => `<li>${esc(x.title)} <span class="muted">${esc(x.file)}</span></li>`).join('')}</ul></details></td><td>${c.tests.length}</td><td>${c.runs.length} run${c.runs.length === 1 ? '' : 's'}</td></tr>`)
  .join('')}</table>`}

<h2>Flaky tests (last ${Math.min(20, runs.length)} runs)</h2>
${latest.git?.sha && latest.git.dirty === false ? '' : `<p class="muted">Outcome flips are not counted for this run: ${latest.git?.dirty ? 'it had uncommitted changes' : 'its commit or working-tree state is unknown'}. Only retries-to-pass count.</p>`}
${flaky.length === 0 ? '<p class="muted">No flaky tests detected. Scores need at least 2 runs of history.</p>' : `<table><tr><th>score</th><th>test</th><th>trend</th></tr>${flaky
  .map((s) => `<tr><td class="warn">${Math.round(s.score * 100)}%</td><td>${esc(s.title)}<br><span class="muted">${esc(s.file)} · ${esc(s.project)}</span></td><td class="trend">${s.trend}</td></tr>`)
  .join('')}</table>`}

<h2>Infrastructure failures</h2>
${infra.length === 0 ? '<p class="muted">None.</p>' : `<p class="muted">The environment failed, not the test: these are left out of flake scores and failure clusters.</p><table><tr><th>test</th><th>error</th></tr>${infra
  .map((x) => `<tr><td>${esc(x.title)}<br><span class="muted">${esc(x.file)} · ${esc(x.project)}${repetition(x)}</span></td><td><code>${esc(x.errorHead ?? '')}</code></td></tr>`)
  .join('')}</table>`}

<h2>Failed tests</h2>
${failed.length === 0 ? '<p class="muted">None.</p>' : `<table><tr><th>test</th><th>error</th></tr>${failed
  .map((x) => `<tr><td>${esc(x.title)}<br><span class="muted">${esc(x.file)} · ${esc(x.project)}${repetition(x)} · attempts: ${x.attempts.join(', ')}</span></td><td><code>${esc(x.errorHead ?? '')}</code></td></tr>`)
  .join('')}</table>`}

<p class="meta" style="margin-top:32px">Generated by @playnium/reporter. History: <code>.playnium/history.jsonl</code> (append-only).</p>
</body></html>`;
}
