import { decisionText, noClustersText, type Decision } from './decision.js';
import { posix } from 'node:path';
import type { AttachmentRef, FailureCluster, FlakeScore, RunErrors, RunRecord, TestRecord } from './types.js';
import { signatureTarget } from './signature.js';
import { attachmentHref, esc, isTrace, shellSafePath } from './attachments.js';
import { RELEASE_AFTER_RUNS, shellArg, SUGGEST_MIN_RUNS, SUGGEST_MIN_SCORE, type QuarantineReport } from './quarantine.js';

// M4-S02: shown when the file has entries or the history suggests some. The add command is
// shown only for an id that is safe to paste inside double quotes (`shellArg`).
const addCommand = (id: string) => {
  const arg = shellArg(id);
  return arg === null ? '<span class="muted">(quote the id for your shell to add it: it has characters a shell would expand)</span>' : `<code>pnpm exec playnium quarantine add ${esc(arg)} --reason "…"</code>`;
};
function quarantineSection(q: QuarantineReport | undefined): string {
  if (!q || (q.entries.length === 0 && q.unknown.length === 0 && q.suggested.length === 0)) return '';
  const day = (iso: string) => esc(iso.slice(0, 10));
  const entries = q.entries.length === 0 ? '<p class="muted">No tests are quarantined.</p>' : `<table><tr><th>test</th><th>since · owner</th><th>reason</th><th>last ${RELEASE_AFTER_RUNS}</th></tr>${q.entries
    .map((e) => `<tr><td>${esc(e.title)}${e.ready ? ' <b class="ok">ready to release</b>' : ''}<br><span class="muted">${esc(e.file)} · ${esc(e.project)}${e.thisRun === 'unexpected' ? ' · <span class="warn">failed this run</span>' : e.thisRun === null ? ' · not run this run' : ''}</span></td><td>${day(e.since)}${e.owner ? `<br><span class="muted">${esc(e.owner)}</span>` : ''}</td><td>${esc(e.reason)}</td><td class="trend">${e.trend}</td></tr>`)
    .join('')}</table>`;
  const unknown = q.unknown.length === 0 ? '' : `<p class="muted">Not in recent history (renamed or deleted?): ${q.unknown.map((id) => `<code>${esc(id)}</code>`).join(', ')}</p>`;
  const suggested = q.suggested.length === 0 ? '' : `<h3>Suggested for quarantine</h3><p class="muted">Flake score at least ${Math.round(SUGGEST_MIN_SCORE * 100)}% over at least ${SUGGEST_MIN_RUNS} runs. Playnium never adds a test: a human does, in a reviewed change.</p><table><tr><th>score</th><th>test</th><th>trend</th></tr>${q.suggested.slice(0, 20)
    .map((s) => `<tr><td class="warn">${Math.round(s.score * 100)}%</td><td>${esc(s.title)}<br><span class="muted">${esc(s.file)} · ${esc(s.project)}</span><br>${addCommand(s.id)}</td><td class="trend">${s.trend}</td></tr>`)
    .join('')}</table>`;
  return `<h2>Quarantine</h2>
<p class="muted">Quarantined tests still run; their failures do not count as failures (<code>.playnium/quarantine.json</code>). A test that passed its last ${RELEASE_AFTER_RUNS} runs is ready to release: <code>pnpm exec playnium quarantine remove "&lt;id&gt;"</code>.</p>
${entries}${unknown}${suggested}
`;
}

// Two clusters can share a headline (`expect(locator).toBeVisible() failed`) and differ only
// in the locator, which lives in the signature (M4-S03). Shown normalized, as clustered.
const locatorLine = (signature: string) => {
  const target = signatureTarget(signature);
  return target === null ? '' : `<div class="muted">locator: <code>${esc(target)}</code></div>`;
};
// `--repeat-each` runs list one row per repetition (M4-S10); counted from 1 for people.
const repetition = (t: TestRecord) => (t.repeatEachIndex === undefined ? '' : ` · repetition ${t.repeatEachIndex + 1}`);
// A failed test's attachments (M4-S04): Playnium markdown inline when it was read, a trace
// with the command that opens it, everything else as a link. Paths are relative to the report.
function attachmentList(t: TestRecord, inline: Map<AttachmentRef, string>, reportDir: string | undefined): string {
  if (!t.attachments?.length) return '';
  const label = (a: AttachmentRef) => (t.attempts.length > 1 ? `attempt ${a.attempt + 1}: ` : '');
  const items = t.attachments.map((a) => {
    const body = inline.get(a);
    if (body !== undefined) return `<li>${label(a)}<details open><summary>${esc(a.name)}</summary><pre>${esc(body)}</pre></details></li>`;
    const href = a.path === undefined ? null : attachmentHref(a.path);
    if (href === null) return `<li>${label(a)}${esc(a.name)} <span class="muted">(${a.path === undefined ? 'not linked: kept in memory, or on another drive' : esc(a.path)})</span></li>`;
    const link = `<a href="${esc(href)}">${esc(a.name)}</a>`;
    // `show-trace` runs from the config folder, where the report folder lives. Shown only for
    // a plain path: people paste it into a shell, and test code chooses attachment paths.
    const tracePath = isTrace(a) ? (reportDir ? posix.normalize(posix.join(reportDir, a.path!)) : a.path!) : '';
    const cmd = tracePath && shellSafePath(tracePath) ? ` · <code>npx playwright show-trace ${esc(tracePath)}</code>` : '';
    return `<li>${label(a)}${link}${cmd}</li>`;
  });
  return `<ul class="att">${items.join('')}</ul>`;
}

export function renderHtml(args: {
  /** What the run came to (M4-S13): shown first, above the counts. */
  decision: Decision;
  latest: RunRecord;
  runs: RunRecord[];
  scores: FlakeScore[];
  clusters: FailureCluster[];
  /** Oldest first; null for a run with no test result. */
  passRates: Array<number | null>;
  /** This run's id was already in the history, so it was not added again (M4-S15). */
  replay?: boolean;
  /** Errors outside any test (M4-S14). */
  runErrors?: RunErrors;
  /** The latest run's infrastructure failures (M4-S08). */
  infra?: TestRecord[];
  /** Attachment bodies to show inline, from `collectInline` (M4-S04). */
  inline?: Map<AttachmentRef, string>;
  /** The report folder relative to the config folder, `/`-separated: for the show-trace command. */
  reportDir?: string;
  /** Quarantined tests, ready to release, suggestions (M4-S02). */
  quarantine?: QuarantineReport;
}): string {
  const { latest, runs, scores, clusters, passRates } = args;
  const inline = args.inline ?? new Map<AttachmentRef, string>();
  const infra = args.infra ?? [];
  const t = latest.totals;
  const flaky = scores.filter((s) => s.score > 0).slice(0, 50);
  const quarantinedIds = new Set(args.quarantine?.entries.map((e) => e.id) ?? []);
  // Quarantined failures stay in the list, tagged, with their attachments: whoever fixes the
  // flake needs the trace. They are only kept out of the clusters and the gate.
  const failed = latest.tests.filter((x) => x.outcome === 'unexpected' && x.category !== 'infra');
  const unawaited = latest.tests.filter((x) => x.unawaited?.length);

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Playnium report</title>
<style>
:root{--bg:#fff;--fg:#1a1a1a;--muted:#6b6b6b;--line:#e6e6e6;--ok:#1f7a3f;--bad:#b3261e;--warn:#9a6700;--card:#fafafa}
@media(prefers-color-scheme:dark){:root{--bg:#111;--fg:#eee;--muted:#9a9a9a;--line:#2a2a2a;--ok:#5fcf80;--bad:#ff7b72;--warn:#e3b341;--card:#181818}}
body{margin:0;padding:16px;background:var(--bg);color:var(--fg);font:15px/1.5 system-ui,sans-serif;max-width:960px;margin-inline:auto}
h1{font-size:20px;margin:0 0 4px}h2{font-size:16px;margin:28px 0 8px}h3{font-size:14px;margin:20px 0 6px}
.meta{color:var(--muted);font-size:13px}
.tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px;margin:16px 0}
.tile{background:var(--card);border:1px solid var(--line);border-radius:8px;padding:10px 12px}
.tile b{display:block;font-size:22px}.ok{color:var(--ok)}.bad{color:var(--bad)}.warn{color:var(--warn)}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{text-align:left;padding:8px 6px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600;font-size:12px;text-transform:uppercase;letter-spacing:.03em}
code{font-family:ui-monospace,monospace;font-size:13px;word-break:break-word}
.trend{font-family:ui-monospace,monospace;letter-spacing:1px}
.bar{display:flex;gap:2px;align-items:flex-end;height:36px}.bar i{flex:1;background:var(--ok);opacity:.8;border-radius:2px 2px 0 0;min-width:4px}
.bar i.low{background:var(--bad)}.bar i.gap{background:none}
.muted{color:var(--muted)}
details summary{cursor:pointer}
.att{margin:6px 0 0;padding-left:18px;font-size:13px}.att pre{white-space:pre-wrap;background:var(--card);border:1px solid var(--line);border-radius:6px;padding:8px;margin:4px 0;font-size:12px}
</style></head><body>
<h1>Playnium report</h1>
<div class="meta">run <code>${esc(latest.runId)}</code> · ${esc(latest.startedAt)} · ${Math.round(latest.durationMs / 1000)}s${latest.git?.branch ? ` · ${esc(latest.git.branch)}` : ''}${latest.git?.sha ? ` @ <code>${esc(latest.git.sha.slice(0, 8))}</code>` : ''} · ${runs.length} run${runs.length === 1 ? '' : 's'} in history</div>
<p class="${args.decision.effectiveStatus === 'passed' ? 'ok' : 'bad'}"><b>${esc(decisionText(args.decision))}</b></p>
${args.replay ? '\n<p class="muted">This run is already in the history and was not added again. Scores and trends include any run recorded since.</p>' : ''}
<div class="tiles">
  <div class="tile"><span class="muted">passed</span><b class="ok">${t.passed}</b></div>
  <div class="tile"><span class="muted">failed</span><b class="${t.failed ? 'bad' : ''}">${t.failed}</b></div>
  <div class="tile"><span class="muted">flaky this run</span><b class="${t.flaky ? 'warn' : ''}">${t.flaky}</b></div>
  <div class="tile"><span class="muted">flaky in history</span><b class="${flaky.length ? 'warn' : ''}">${flaky.length}</b></div>
  <div class="tile"><span class="muted">skipped</span><b>${t.skipped}</b></div>
${t.quarantined === undefined && !args.quarantine?.entries.length ? '' : `  <div class="tile"><span class="muted">quarantined, failed</span><b class="${t.quarantined ? 'warn' : ''}">${t.quarantined ?? 0}</b></div>
`}</div>

<h2>Pass rate, last ${passRates.length} runs</h2>
<div class="bar" title="${passRates.map((p) => p ?? 'n/a').join(', ')}">${passRates.map((p) => p === null ? '<i class="gap" title="no test result"></i>' : `<i style="height:${Math.max(4, p)}%" class="${p < 90 ? 'low' : ''}"></i>`).join('')}</div>
<div class="meta">${passRates.map((p) => p === null ? 'n/a' : p + '%').join(' · ')}</div>

${args.runErrors?.count ? `<h2>Errors outside any test</h2>
<p>${args.runErrors.count} error${args.runErrors.count === 1 ? '' : 's'}.${args.runErrors.first ? ` The first: <code>${esc(args.runErrors.first)}</code>` : ''}</p>

` : ''}<h2>Failure clusters (this run)</h2>
${clusters.length === 0 ? `<p class="muted">${noClustersText(args.decision, latest.tests)}</p>` : `<table><tr><th>#</th><th>signature</th><th>tests</th><th>seen in</th></tr>${clusters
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

${quarantineSection(args.quarantine)}${unawaited.length === 0 ? '' : `<h2>Assertions nobody awaited</h2>
<p class="muted">Still running when their test ended (M1-S07). An unawaited <code>expect.poll</code> or <code>toPass</code> lets a test pass without its result: add <code>await</code>.</p><table><tr><th>test</th><th>assertion</th><th>at</th></tr>${unawaited
  .flatMap((x) => x.unawaited!.map((u) => `<tr><td>${esc(x.title)}<br><span class="muted">${esc(x.file)} · ${esc(x.project)}${repetition(x)}</span></td><td><code>${esc(u.assertion)}</code></td><td><code>${esc(u.location)}</code></td></tr>`))
  .join('')}</table>
`}
<h2>Failed tests</h2>
${failed.length === 0 ? '<p class="muted">None.</p>' : `<table><tr><th>test</th><th>error</th></tr>${failed
  .map((x) => `<tr><td>${esc(x.title)}${quarantinedIds.has(x.id) ? ' <b class="warn">quarantined</b>' : ''}<br><span class="muted">${esc(x.file)} · ${esc(x.project)}${repetition(x)} · attempts: ${x.attempts.join(', ')}</span></td><td><code>${esc(x.errorHead ?? '')}</code>${attachmentList(x, inline, args.reportDir)}</td></tr>`)
  .join('')}</table>`}

<p class="meta" style="margin-top:32px">Generated by @playnium/reporter. History: <code>.playnium/history.jsonl</code> (appended to; the oldest runs are dropped past <code>history.maxRuns</code>/<code>maxBytes</code>).</p>
</body></html>`;
}
