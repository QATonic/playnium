import { appendFileSync } from 'node:fs';
import { signatureTarget } from './signature.js';
import { decisionText, noClustersText, type Decision } from './decision.js';
import type { FailureCluster, FlakeScore, RunErrors, RunRecord, TestRecord } from './types.js';

/**
 * The markdown block the reporter appends to `$GITHUB_STEP_SUMMARY` (M4-S05): the run's
 * totals, the top clusters and the top flaky tests, and a link to the full report when
 * `PLAYNIUM_REPORT_URL` is an http(s) URL. Every text comes from error messages and test
 * titles, so it is clipped and escaped; rows are dropped, then texts shortened, until the
 * block fits in `SUMMARY_MAX_BYTES`.
 */
const TOP = 5;
export const SUMMARY_MAX_BYTES = 2048;

// Code points, not UTF-16 units: a cut never splits an emoji into a lone surrogate.
const flat = (s: string) => Array.from(s.replace(/\s+/g, ' ').trim());
const clip = (s: string, n: number) => {
  const c = flat(s);
  return c.length <= n ? c.join('') : c.slice(0, n - 1).join('') + '…';
};
// The end of the string: a trend runs oldest to newest, and the newest runs matter most.
const clipEnd = (s: string, n: number) => {
  const c = flat(s);
  return c.length <= n ? c.join('') : '…' + c.slice(-(n - 1)).join('');
};

// Plain text: a backslash before each character markdown, a table or inline HTML would read,
// and a word joiner (U+2060) that keeps GitHub from turning a URL, `www.`, an e-mail
// address, an @mention or an #issue in a test title into a link.
const text = (s: string, n: number) =>
  clip(s, n)
    .replace(/[\\`*_{}[\]()<>#+!|~&$]/g, '\\$&')
    .replace(/:\/\//g, ':⁠//')
    .replace(/(www)\./gi, '$1⁠.')
    .replace(/[@#]/g, '$&⁠');

// A code span whose fence is longer than any backtick run inside it, so the content cannot
// close it. Inside a table cell `|` still splits the row unless escaped; GitHub drops the `\`.
function code(t: string): string {
  if (!t) return '';
  t = t.replace(/\|/g, '\\|');
  const longest = Math.max(0, ...(t.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  const pad = t.startsWith('`') || t.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${t}${pad}${fence}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const heading = (title: string, shown: number, total: number) => `#### ${title} (${total > shown ? `top ${shown} of ${total}` : total})`;

export interface GithubSummaryArgs {
  decision: Decision;
  latest: RunRecord;
  runs: RunRecord[];
  scores: FlakeScore[];
  clusters: FailureCluster[];
  infra: TestRecord[];
  /** This run's id was already in the history, so it was not added again (M4-S15). */
  replay?: boolean;
  /** Errors outside any test (M4-S14). */
  runErrors?: RunErrors;
  /** The reporter's `window`: a full window means older runs exist that were not read. */
  window?: number;
  reportUrl?: string;
}

export function githubSummary(args: GithubSummaryArgs): string {
  const flaky = args.scores.filter((s) => s.score > 0);
  // Drop rows, flaky first, until the block fits: a run with long titles still gets a summary.
  let clusterRows = Math.min(TOP, args.clusters.length);
  let flakyRows = Math.min(TOP, flaky.length);
  // The clip lengths count characters: 100 emoji are 400 bytes.
  let width = 1;
  for (;;) {
    const md = render(args, flaky, clusterRows, flakyRows, width);
    if (Buffer.byteLength(md) <= SUMMARY_MAX_BYTES || width < 0.3) return md;
    if (clusterRows <= 1 && flakyRows <= 1) width -= 0.25;
    else if (flakyRows >= clusterRows) flakyRows--;
    else clusterRows--;
  }
}

function render(args: GithubSummaryArgs, flaky: FlakeScore[], clusterRows: number, flakyRows: number, width: number): string {
  const w = (n: number) => Math.round(n * width);
  const { latest, runs, clusters, infra } = args;
  const t = latest.totals;
  // Fixed words and counts, no user text: safe as markdown.
  const lines: string[] = ['### Playnium', '', `**${decisionText(args.decision)}**`, ''];

  lines.push(`**${t.passed} passed · ${t.failed} failed · ${t.flaky} flaky · ${t.skipped} skipped${t.quarantined ? ` · ${t.quarantined} quarantined` : ''}** · ${flaky.length} flaky in history`, '');
  const where = [
    latest.git?.branch ? code(clip(latest.git.branch, w(40))) : '',
    latest.git?.sha ? `${latest.git?.branch ? '@ ' : ''}${code(latest.git.sha.slice(0, 8))}` : '',
  ].filter(Boolean).join(' ');
  // Same wording as the stdout line: a full window means there are older runs it did not read.
  const history = args.window !== undefined && runs.length >= args.window
    ? `${runs.length}+ runs in history (the last ${runs.length} analyzed)`
    : `${plural(runs.length, 'run')} in history`;
  lines.push(`${where ? `${where} · ` : ''}${history}`);
  if (args.replay) lines.push('', 'This run is already in the history: trends include any run recorded since.');
  if (args.runErrors?.count) lines.push('', `${plural(args.runErrors.count, 'error')} outside any test.${args.runErrors.first ? ` The first: ${code(clip(args.runErrors.first, w(100)))}` : ''}`);
  if (infra.length) lines.push('', `${plural(infra.length, 'infrastructure failure')}, left out of scores and clusters.`);
  const unawaited = latest.tests.reduce((n, x) => n + (x.unawaited?.length ?? 0), 0);
  if (unawaited) lines.push('', `${plural(unawaited, 'assertion')} nobody awaited: listed in the report.`);

  lines.push('');
  if (clusters.length === 0) lines.push(noClustersText(args.decision, latest.tests));
  else {
    lines.push(heading('Failure clusters', clusterRows, clusters.length), '', '| failures | error | locator |', '|---:|---|---|');
    for (const c of clusters.slice(0, clusterRows)) {
      const target = signatureTarget(c.signature);
      lines.push(`| ${c.count} | ${code(clip(c.head, w(100)))} | ${target === null ? '' : code(clip(target, w(60)))} |`);
    }
  }

  lines.push('');
  if (flaky.length === 0) lines.push(`No flaky tests in the last ${plural(runs.length, 'run')}.`);
  else {
    lines.push(heading(`Flaky tests, last ${plural(runs.length, 'run')}`, flakyRows, flaky.length), '', '| score | test | trend |', '|---:|---|---|');
    for (const s of flaky.slice(0, flakyRows)) {
      lines.push(`| ${Math.round(s.score * 100)}% | ${text(s.title, w(60))} <sub>${text(s.file, w(40))} · ${text(s.project, w(20))}</sub> | ${code(clipEnd(s.trend, 20))} |`);
    }
  }

  // Angle brackets keep parentheses in the URL from ending the link; no spaces or brackets
  // are allowed in it, and only http(s), so a variable cannot turn into a script link.
  if (args.reportUrl && /^https?:\/\/[^\s<>]+$/i.test(args.reportUrl)) lines.push('', `[Full Playnium report](<${args.reportUrl}>)`);
  return lines.join('\n') + '\n';
}

/**
 * Appends to the job summary file. Never throws into the run: a summary that cannot be
 * rendered or written is one warning, and the test results stand.
 */
export function writeGithubSummary(file: string, markdown: string | (() => string), warn: (message: string) => void = console.warn): void {
  try {
    appendFileSync(file, typeof markdown === 'string' ? markdown : markdown(), 'utf8');
  } catch (error) {
    warn(`[playnium] could not write the GitHub job summary to ${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
