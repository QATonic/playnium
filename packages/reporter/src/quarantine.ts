import type { FullResult } from '@playwright/test/reporter';
import type { FlakeScore, Outcome, RunRecord, TestRecord } from './types.js';

/**
 * Quarantine (M4-S02): known-flaky tests a human listed in `.playnium/quarantine.json`. They
 * still run and still go into history; their failures are counted apart from real ones and,
 * by default, do not fail the run. The reporter suggests candidates and says when one has
 * passed long enough to come out. It never writes the file: the `playnium` CLI does, and a
 * human reviews the diff.
 */
export interface QuarantineEntry {
  /** ISO 8601: when it was quarantined. */
  since: string;
  /** Why, for the reviewer and for whoever releases it: a ticket, a cause. */
  reason: string;
  owner?: string;
}
/** The file: `{ "<test id>": entry }`. A test id is `project::file::title › path`, as in history. */
export type QuarantineFile = Record<string, QuarantineEntry>;

/** A quarantined test that passed this many runs in a row may come out. */
export const RELEASE_AFTER_RUNS = 10;
/** Suggested for quarantine: a flake score at least this, over at least `SUGGEST_MIN_RUNS` runs. */
export const SUGGEST_MIN_SCORE = 0.3;
export const SUGGEST_MIN_RUNS = 5;

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/**
 * Parses the file. Anything malformed rejects the whole file (`entries` empty, `error` says
 * why): a half-read quarantine could hide a real failure, so a broken file gates as if absent.
 */
export function parseQuarantine(text: string): { entries: Map<string, QuarantineEntry>; error?: string } {
  const fail = (error: string) => ({ entries: new Map<string, QuarantineEntry>(), error });
  let data: unknown;
  try { data = JSON.parse(text); } catch (e) { return fail(`not valid JSON (${(e as Error).message})`); }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return fail('must be an object of test id → { since, reason, owner? }');
  const entries = new Map<string, QuarantineEntry>();
  for (const [id, raw] of Object.entries(data)) {
    if (id.split('::').length < 3) return fail(`${JSON.stringify(id)} is not a test id (project::file::title)`);
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return fail(`${JSON.stringify(id)}: the entry must be an object`);
    const { since, reason, owner } = raw as Record<string, unknown>;
    if (typeof since !== 'string' || !ISO.test(since) || Number.isNaN(Date.parse(since))) return fail(`${JSON.stringify(id)}: "since" must be an ISO 8601 time`);
    if (typeof reason !== 'string' || !reason.trim()) return fail(`${JSON.stringify(id)}: "reason" must be a non-empty string`);
    if (owner !== undefined && typeof owner !== 'string') return fail(`${JSON.stringify(id)}: "owner" must be a string`);
    entries.set(id, owner === undefined ? { since, reason } : { since, reason, owner });
  }
  return { entries };
}

/** Keys sorted, fields in a fixed order, 2-space indent, trailing newline: diffs show only real changes. */
export function serializeQuarantine(entries: Map<string, QuarantineEntry>): string {
  if (entries.size === 0) return '{}\n';
  const ids = [...entries.keys()].sort();
  // Built by hand rather than through an object: an id is user text, and "__proto__" as a key
  // of a plain object literal would set its prototype instead of adding an entry.
  const body = ids.map((id) => {
    const e = entries.get(id)!;
    const fields = [`    "since": ${JSON.stringify(e.since)}`, `    "reason": ${JSON.stringify(e.reason)}`];
    if (e.owner !== undefined) fields.push(`    "owner": ${JSON.stringify(e.owner)}`);
    return `  ${JSON.stringify(id)}: {\n${fields.join(',\n')}\n  }`;
  });
  return `{\n${body.join(',\n')}\n}\n`;
}

export interface QuarantinedTest extends QuarantineEntry {
  id: string;
  title: string;
  file: string;
  project: string;
  /** The last runs that ran it, oldest → newest, up to `RELEASE_AFTER_RUNS`: ✓ ✗ ~ (retried to pass). */
  trend: string;
  /** Its outcome in the latest run, `null` if it did not run there. */
  thisRun: Outcome | null;
  /** Passed the last `RELEASE_AFTER_RUNS` runs that ran it. */
  ready: boolean;
}

export interface QuarantineReport {
  /** Quarantined tests seen in the runs, in file order. */
  entries: QuarantinedTest[];
  /** Ids of quarantined tests that failed in the latest run. */
  failed: string[];
  readyToRelease: string[];
  /** Flaky enough to quarantine, not quarantined. Never added by the reporter. */
  suggested: FlakeScore[];
  /** Ids in the file that no run has: renamed or deleted tests, or a typo added with --force. */
  unknown: string[];
}

/**
 * One outcome per run for a test: every `--repeat-each` repetition counts, and infrastructure
 * failures say nothing about the test. Runs that did not run it (absent, skipped) are left out.
 */
function runOutcome(tests: TestRecord[]): Outcome | null {
  const ran = tests.filter((t) => t.category !== 'infra' && t.outcome !== 'skipped');
  if (ran.length === 0) return null;
  if (ran.some((t) => t.outcome === 'unexpected')) return 'unexpected';
  if (ran.some((t) => t.outcome === 'flaky')) return 'flaky';
  return 'expected';
}
const glyph = (o: Outcome) => (o === 'expected' ? '✓' : o === 'flaky' ? '~' : o === 'skipped' ? '·' : '✗');

/** `runs` oldest → newest, the latest last; read at least `RELEASE_AFTER_RUNS` of them. */
export function quarantineReport(runs: RunRecord[], quarantined: Map<string, QuarantineEntry>, scores: FlakeScore[]): QuarantineReport {
  const latest = runs[runs.length - 1];
  const entries: QuarantinedTest[] = [];
  const unknown: string[] = [];
  for (const [id, entry] of quarantined) {
    let meta: TestRecord | undefined;
    const outcomes: Outcome[] = [];
    for (const run of runs) {
      const mine = run.tests.filter((t) => t.id === id);
      if (mine.length) meta = mine[mine.length - 1];
      const o = runOutcome(mine);
      if (o) outcomes.push(o);
    }
    if (!meta) { unknown.push(id); continue; }
    const last = outcomes.slice(-RELEASE_AFTER_RUNS);
    const mineNow = latest ? latest.tests.filter((t) => t.id === id) : [];
    entries.push({
      id, title: meta.title, file: meta.file, project: meta.project, ...entry,
      trend: last.map(glyph).join(''),
      thisRun: mineNow.length ? (runOutcome(mineNow) ?? 'skipped') : null,
      ready: last.length === RELEASE_AFTER_RUNS && last.every((o) => o === 'expected'),
    });
  }
  return {
    entries,
    failed: entries.filter((e) => e.thisRun === 'unexpected').map((e) => e.id),
    readyToRelease: entries.filter((e) => e.ready).map((e) => e.id),
    suggested: scores.filter((s) => s.score >= SUGGEST_MIN_SCORE && s.runsSeen >= SUGGEST_MIN_RUNS && !quarantined.has(s.id)),
    unknown,
  };
}

/**
 * Whether the reporter turns a failed run into a passed one (the `onEnd` status override):
 * only when every reason it failed is a quarantined test. Not when it was interrupted or hit
 * the global timeout, not after an error outside any test (global setup, a worker crash, no
 * tests found), and not when no test failed at all (the run failed for something else).
 */
export function shouldPass(args: {
  status: FullResult['status'];
  gate: boolean;
  quarantined: Map<string, QuarantineEntry>;
  tests: TestRecord[];
  failOnFlakyTests: boolean;
  globalErrors: number;
}): boolean {
  const { status, gate, quarantined, tests } = args;
  if (!gate || status !== 'failed' || args.globalErrors > 0 || quarantined.size === 0) return false;
  const unexpected = tests.filter((t) => t.outcome === 'unexpected');
  const flaky = args.failOnFlakyTests ? tests.filter((t) => t.outcome === 'flaky') : [];
  const reasons = [...unexpected, ...flaky];
  return reasons.length > 0 && reasons.every((t) => quarantined.has(t.id));
}
