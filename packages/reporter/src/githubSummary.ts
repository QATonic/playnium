import { appendFileSync } from 'node:fs';
import { signatureTarget } from './signature.js';
import type { FailureCluster, FlakeScore, RunRecord, TestRecord } from './types.js';

/**
 * The markdown block the reporter appends to `$GITHUB_STEP_SUMMARY` (M4-S05): the run's
 * totals, the top clusters and the top flaky tests, and a link to the full report when
 * `PLAYNIUM_REPORT_URL` is an http(s) URL. Every text comes from error messages and test
 * titles, so it is clipped and escaped: about 2 KB for a run with a few failures.
 */
const TOP = 5;

const clip = (s: string, n: number) => {
  const flat = s.replace(/\s+/g, ' ').trim();
  return flat.length <= n ? flat : flat.slice(0, n - 1) + '…';
};

// Plain text: a backslash before each character markdown, a table or inline HTML would read.
const text = (s: string, n: number) => clip(s, n).replace(/[\\`*_{}[\]()<>#+!|~&]/g, '\\$&');

// A code span whose fence is longer than any backtick run inside it, so the content cannot
// close it. Inside a table cell `|` still splits the row unless escaped; GitHub drops the `\`.
function code(s: string, n: number): string {
  const t = clip(s, n).replace(/\|/g, '\\|');
  const longest = Math.max(0, ...(t.match(/`+/g) ?? []).map((m) => m.length));
  const fence = '`'.repeat(longest + 1);
  const pad = t.startsWith('`') || t.endsWith('`') ? ' ' : '';
  return `${fence}${pad}${t}${pad}${fence}`;
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const heading = (title: string, shown: number, total: number) => `#### ${title} (${total > shown ? `top ${shown} of ${total}` : total})`;

export function githubSummary(args: {
  latest: RunRecord;
  runs: RunRecord[];
  scores: FlakeScore[];
  clusters: FailureCluster[];
  infra: TestRecord[];
  reportUrl?: string;
}): string {
  const { latest, runs, clusters, infra } = args;
  const t = latest.totals;
  const flaky = args.scores.filter((s) => s.score > 0);
  const lines: string[] = ['### Playnium', ''];

  lines.push(`**${t.passed} passed · ${t.failed} failed · ${t.flaky} flaky · ${t.skipped} skipped** · ${flaky.length} flaky in history`);
  const where = [
    latest.git?.branch ? text(latest.git.branch, 60) : '',
    latest.git?.sha ? `${latest.git?.branch ? '@ ' : ''}${code(latest.git.sha.slice(0, 8), 8)}` : '',
  ].filter(Boolean).join(' ');
  lines.push(`${where ? `${where} · ` : ''}${plural(runs.length, 'run')} in history`);
  if (infra.length) lines.push('', `${plural(infra.length, 'infrastructure failure')}, left out of scores and clusters.`);

  lines.push('');
  if (clusters.length === 0) lines.push('No failures.');
  else {
    lines.push(heading('Failure clusters', Math.min(TOP, clusters.length), clusters.length), '', '| failures | error | locator |', '|---:|---|---|');
    for (const c of clusters.slice(0, TOP)) {
      const target = signatureTarget(c.signature);
      lines.push(`| ${c.count} | ${code(c.head, 120)} | ${target === null ? '' : code(target, 80)} |`);
    }
  }

  lines.push('');
  if (flaky.length === 0) lines.push(`No flaky tests in the last ${plural(runs.length, 'run')}.`);
  else {
    lines.push(heading(`Flaky tests, last ${plural(runs.length, 'run')}`, Math.min(TOP, flaky.length), flaky.length), '', '| score | test | trend |', '|---:|---|---|');
    for (const s of flaky.slice(0, TOP)) {
      lines.push(`| ${Math.round(s.score * 100)}% | ${text(s.title, 80)} <sub>${text(s.file, 60)} · ${text(s.project, 30)}</sub> | ${code(s.trend, 20)} |`);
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
