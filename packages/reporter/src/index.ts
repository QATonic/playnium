import type { FullConfig, FullResult, Reporter, Suite, TestCase, TestError, TestResult, TestStep } from '@playwright/test/reporter';
import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { differingTests, findRun, HISTORY_SCHEMA, HistoryStore } from './store.js';
import { ANSI, clusterId, errorHead, errorSignature, errorTarget, signatureTarget } from './signature.js';
import { createRedactor, type RedactOptions } from './redact.js';
import { failureClusters, flakeScores, infraFailures, summary } from './analyze.js';
import { isInfraFailure } from './infra.js';
import { combinedOutcome } from './outcome.js';
import { renderHtml } from './html.js';
import { githubSummary, writeGithubSummary } from './githubSummary.js';
import { attachmentRef, collectInline, inlinable, INLINE_MAX_BYTES, INLINE_TOTAL_BYTES } from './attachments.js';
import { UnawaitedSteps } from './unawaited.js';
import { attemptVeto, type Veto } from './veto.js';
import { parseQuarantine, printable, quarantineReport, RELEASE_AFTER_RUNS, shouldPass, type QuarantineEntry } from './quarantine.js';
import { decide, decisionText } from './decision.js';
import type { AttachmentRef, RunRecord, Status, TestRecord } from './types.js';

export type { RunRecord, TestRecord, AttachmentRef, FlakeScore, FailureCluster } from './types.js';
export type { UnawaitedAssertion } from './unawaited.js';
export type { QuarantineEntry, QuarantineFile } from './quarantine.js';
export { errorSignature, errorHead } from './signature.js';
export { flakeScores, failureClusters, summary } from './analyze.js';
export { HistoryStore } from './store.js';
export type { PruneOptions, PruneResult } from './store.js';
export type { RedactOptions } from './redact.js';

export interface PlayniumReporterOptions {
  /** Where history lives. Default `.playnium/history.jsonl` under the config root. */
  historyFile?: string;
  /** Output folder for the HTML report. Default `playnium-report`. */
  outputDir?: string;
  /** How many past runs to analyze. Default 20. */
  window?: number;
  /** Print a short summary to stdout at the end. Default true. */
  stdout?: boolean;
  /**
   * Scrub secrets and personal data from error text before it is stored. Builtin rules
   * are on by default; `patterns` adds your own. Best-effort, see the README.
   */
  redact?: RedactOptions;
  /**
   * Assertions still running when their test ended, i.e. nobody awaited them (M1-S07): an
   * unawaited `expect.poll` or `toPass` lets a test pass without its result. `'warn'` (default)
   * lists them in the report, `summary.json` and stdout; `'error'` also fails the run;
   * `'off'` ignores them.
   */
  unawaited?: 'warn' | 'error' | 'off';
  /**
   * Known-flaky tests a human listed (M4-S02). They still run; a failure of one counts in
   * `totals.quarantined`, not `totals.failed`. Edit the file with `playnium quarantine`.
   */
  quarantine?: {
    /** Default `.playnium/quarantine.json` next to the Playwright config. */
    file?: string;
    /**
     * Default `true`: a run whose only failures are quarantined tests passes (exit code 0).
     * `false` keeps the exit code Playwright set; the totals are split either way.
     */
    gate?: boolean;
  };
  /**
   * Caps on the history file (M4-S07). Once it has more than `maxRuns` runs or more than
   * `maxBytes` bytes, the oldest runs are dropped down to 90% of the cap, never below the
   * runs the report analyzes. The one time history is rewritten: atomically, and said on
   * stderr. Default `{ maxRuns: 200, maxBytes: 50_000_000 }`; 0 means no cap.
   */
  history?: { maxRuns?: number; maxBytes?: number };
}

const HISTORY_DEFAULTS = { maxRuns: 200, maxBytes: 50_000_000 };

/** A cap from the options, or its default when it is not a whole number of at least 0. */
function historyCap(value: unknown, name: 'maxRuns' | 'maxBytes'): number {
  if (value === undefined) return HISTORY_DEFAULTS[name];
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return value;
  console.error(`[playnium] history.${name} must be a whole number, 0 or more (0: no cap); using ${HISTORY_DEFAULTS[name]}`);
  return HISTORY_DEFAULTS[name];
}

const mb = (bytes: number) => (bytes / 1e6).toFixed(1);

// A single-line error can be megabytes (a dumped response). Redaction runs on a bounded
// prefix; the cut can split a token, so the trailing partial word is dropped with it.
const MAX_ERROR_LINE = 4000;
function firstLine(message: string): string {
  const line = (message.trim().split(/\r?\n/)[0] ?? '').replace(ANSI, '');
  if (line.length <= MAX_ERROR_LINE) return line;
  // Drop the run of token characters at the cut (walked by hand: a `[...]+$` regex is
  // quadratic here). The marker keeps the line, and so the signature, from being empty
  // when the whole message was one unbroken blob.
  let end = MAX_ERROR_LINE;
  while (end > 0 && TOKEN_CHAR.test(line[end - 1]!)) end--;
  return line.slice(0, end) + '[truncated]';
}
const TOKEN_CHAR = /[A-Za-z0-9._~+\/=%@:-]/;
// ANSI (from signature.ts): Playwright colours matcher output. Colour codes are noise in a
// stored headline and sit directly against the values they wrap, which hides those values
// from the redaction rules.

/** The file's text if it is at most INLINE_MAX_BYTES; null if bigger or unreadable. */
function readSmall(file: string): string | null {
  try {
    return statSync(file).size > INLINE_MAX_BYTES ? null : readFileSync(file, 'utf8');
  } catch {
    return null;
  }
}

function gitInfo(cwd: string): RunRecord['git'] {
  // No shell (a timeout then kills git itself, not a cmd.exe that leaves it holding the pipe),
  // in the config's directory (the repository the tests belong to, not wherever the runner
  // was started), and without optional locks (`status` would otherwise take .git/index.lock
  // and could make a git command you run at the same moment fail).
  const q = (...args: string[]) => { try { return execFileSync('git', ['--no-optional-locks', ...args], { cwd, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).toString().trim(); } catch { return undefined; } };
  // Tracked files only: untracked output (reports, traces) that a project forgot to ignore
  // would otherwise mark every run dirty. Unknown (no git) stays undefined, which the flake
  // score treats as "not clean" (M4-S08).
  const status = q('status', '--porcelain', '--untracked-files=no');
  return {
    branch: process.env.GITHUB_REF_NAME ?? process.env.CI_COMMIT_REF_NAME ?? q('rev-parse', '--abbrev-ref', 'HEAD'),
    sha: process.env.GITHUB_SHA ?? process.env.CI_COMMIT_SHA ?? q('rev-parse', 'HEAD'),
    dirty: status === undefined ? undefined : status.length > 0,
  };
}

/**
 * `PLAYNIUM_RUN_ID` names the run (M4-S01): a merge step that runs again with the same
 * name appends nothing. Trimmed, at most 200 characters; empty means unnamed.
 */
function namedRunId(): string | undefined {
  // Control characters go: the id is printed, and a newline could start a CI log command.
  const id = process.env.PLAYNIUM_RUN_ID?.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  return id ? id.slice(0, 200) : undefined;
}

function ciInfo(): RunRecord['ci'] {
  if (process.env.GITHUB_ACTIONS) return { provider: 'github', buildId: process.env.GITHUB_RUN_ID };
  if (process.env.GITLAB_CI) return { provider: 'gitlab', buildId: process.env.CI_PIPELINE_ID };
  if (process.env.CIRCLECI) return { provider: 'circleci', buildId: process.env.CIRCLE_BUILD_NUM };
  if (process.env.CI) return { provider: 'unknown' };
  return undefined;
}

/**
 * Playnium reporter: run history, flake scoring, failure clustering, single-file HTML.
 * Add alongside your existing reporters — it does not replace them.
 */
export default class PlayniumReporter implements Reporter {
  private rootDir = process.cwd();
  private startedAt = new Date();
  private tests = new Map<string, TestRecord>();
  // Tests with at least one failing attempt that was not infrastructure: that failure is the
  // real one, whatever a later attempt hit.
  private appFailed = new Set<string>();
  // Per record: the start time of each attempt (for time order), and each TestCase's latest
  // start and outcome. Under `merge-reports` one test can come from two blobs as two TestCase
  // objects (a re-run shard job), replayed in blob-name order, not time order (M4-S01).
  private attemptStarts = new Map<string, number[]>();
  private cases = new Map<string, Map<TestCase, { start: number; outcome: TestRecord['outcome'] }>>();
  private readonly opts: Required<Omit<PlayniumReporterOptions, 'redact' | 'quarantine' | 'history'>>;
  private readonly historyCaps: { maxRuns: number; maxBytes: number };
  private readonly quarantineGate: boolean;
  private quarantineFile: string;
  private quarantined = new Map<string, QuarantineEntry>();
  private failOnFlakyTests = false;
  // Errors outside any test (global setup, a worker crash, no tests found): the run failed for
  // something quarantine cannot excuse.
  private globalErrors = 0;
  private firstGlobalError = '';
  private suite: Suite | undefined;
  private readonly redact: (text: string) => string;
  private outDir = '';
  // Bodies of in-memory Playnium markdown attachments small enough to inline: the record keeps
  // a reference only, and history never sees the text (M4-S04).
  private bodies = new Map<AttachmentRef, string>();
  private bodyBytes = 0;
  private readonly steps = new UnawaitedSteps();
  // Tests with an attempt that failed for something quarantine must not excuse, and what (M4-S11,
  // M4-S12); for the others it is only a reason to show (M4-S13). Kept here, not on the record:
  // it is about this run's exit status and nothing reads it from history.
  private vetoed = new Map<TestRecord, Veto>();

  constructor(options: PlayniumReporterOptions = {}) {
    this.opts = { historyFile: options.historyFile ?? '', outputDir: options.outputDir ?? 'playnium-report', window: options.window ?? 20, stdout: options.stdout ?? true, unawaited: options.unawaited ?? 'warn' };
    this.historyCaps = { maxRuns: historyCap(options.history?.maxRuns, 'maxRuns'), maxBytes: historyCap(options.history?.maxBytes, 'maxBytes') };
    // Pruning never keeps fewer runs than the report reads: a cap at or below that rewrites
    // the file on nearly every run.
    const readRuns = Math.max(this.opts.window, RELEASE_AFTER_RUNS);
    if (this.historyCaps.maxRuns > 0 && this.historyCaps.maxRuns <= readRuns) console.error(`[playnium] history.maxRuns ${this.historyCaps.maxRuns} is not above the ${readRuns} runs the report reads: the history will be rewritten on almost every run. Set it well above window.`);
    this.redact = createRedactor(options.redact);
    this.quarantineGate = options.quarantine?.gate ?? true;
    this.quarantineFile = options.quarantine?.file ?? '';
  }

  printsToStdio() { return false; }

  onBegin(config: FullConfig, suite: Suite) {
    this.suite = suite;
    // `config.rootDir` is the test directory; outputs belong next to the config file.
    this.rootDir = config.configFile ? dirname(config.configFile) : config.rootDir;
    this.startedAt = new Date();
    if (!this.opts.historyFile) this.opts.historyFile = join(this.rootDir, '.playnium', 'history.jsonl');
    this.outDir = resolve(this.rootDir, this.opts.outputDir);
    this.failOnFlakyTests = (config as { failOnFlakyTests?: boolean }).failOnFlakyTests === true;
    this.quarantineFile = this.quarantineFile ? resolve(this.rootDir, this.quarantineFile) : join(this.rootDir, '.playnium', 'quarantine.json');
    this.quarantined = readQuarantine(this.quarantineFile);
  }

  onError(error: TestError) {
    // A thrown value that is not an Error has `value` and no `message`; `String` because a
    // reporter must not throw on whatever a runner hands it.
    if (this.globalErrors++ === 0) this.firstGlobalError = errorHead(this.redact(firstLine(String(error.message ?? error.value ?? ''))));
  }

  onStepBegin(_test: TestCase, result: TestResult, step: TestStep) {
    if (this.opts.unawaited !== 'off') this.steps.begin(result, step);
  }

  onStepEnd(_test: TestCase, result: TestResult, step: TestStep) {
    if (this.opts.unawaited !== 'off') this.steps.end(result, step);
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const file = relative(this.rootDir, test.location.file);
    const projectConfig = test.parent.project();
    const project = projectConfig?.name ?? '';
    const id = `${project}::${file}::${test.titlePath().slice(3).join(' › ')}`;
    // Retries of one repetition are attempts of one record; each `--repeat-each` repetition is
    // its own record (M4-S10), with the same id. Before, the last repetition to finish
    // overwrote the others, and a failure followed by a pass vanished from the run.
    const repeats = (projectConfig?.repeatEach ?? 1) > 1;
    const key = repeats ? `${id}#${test.repeatEachIndex}` : id;
    const rec: TestRecord = this.tests.get(key) ?? { id, ...(repeats ? { repeatEachIndex: test.repeatEachIndex } : {}), title: test.title, file, project, outcome: 'expected', attempts: [], durationMs: 0, errorSignature: null, errorHead: null };
    // A missing or invalid start time counts as now, so such results keep replay order.
    const started = result.startTime instanceof Date && Number.isFinite(result.startTime.getTime()) ? result.startTime.getTime() : Date.now();
    const starts = this.attemptStarts.get(key) ?? [];
    this.attemptStarts.set(key, starts);
    // Attempts in time order. Within a run they arrive in order; an earlier blob replayed late
    // is slotted in, and the attachments of the attempts after it move up one.
    let attempt = starts.length;
    while (attempt > 0 && starts[attempt - 1]! > started) attempt--;
    starts.splice(attempt, 0, started);
    rec.attempts.splice(attempt, 0, result.status as Status);
    for (const ref of rec.attachments ?? []) if (ref.attempt >= attempt) ref.attempt++;
    // Only a failing attempt's attachments can end up in the report; a passing one's are
    // dropped anyway, so they are not even looked at (P-2).
    const failing = result.status !== 'passed' && result.status !== 'skipped';
    for (const a of failing ? result.attachments : []) {
      const ref = attachmentRef(a, attempt, this.outDir);
      // No more than the report can show inline: past the total, they would only be held.
      if (!a.path && a.body && inlinable(ref) && a.body.length <= INLINE_MAX_BYTES && this.bodyBytes + a.body.length <= INLINE_TOTAL_BYTES) {
        const text = a.body.toString('utf8');
        this.bodies.set(ref, text);
        this.bodyBytes += Buffer.byteLength(text);
      }
      (rec.attachments ??= []).push(ref);
    }
    rec.durationMs += result.duration;
    // Only a passed attempt: a failed, timed-out or interrupted one can leave awaited
    // assertions running (a throw before the `await`, an outer `toPass` cut off, a crash).
    const open = this.steps.take(result, this.rootDir, this.redact);
    for (const u of result.status === 'passed' ? open : []) {
      const list = (rec.unawaited ??= []);
      if (!list.some((x) => x.assertion === u.assertion && x.location === u.location)) list.push(u);
    }
    const byCase = this.cases.get(key) ?? new Map();
    this.cases.set(key, byCase);
    byCase.set(test, { start: Math.max(byCase.get(test)?.start ?? -Infinity, started), outcome: test.outcome() });
    rec.outcome = combinedOutcome([...byCase.values()]);
    const msg = result.error?.message ?? result.errors[0]?.message;
    if (msg && (result.status === 'failed' || result.status === 'timedOut')) {
      // Redact before anything is derived or truncated: the signature and the headline are
      // what reach history.jsonl, summary.json and the HTML report.
      const line = this.redact(firstLine(msg));
      // The locator the failure is about goes into the signature too (M4-S03), through the
      // same redaction first: `getByText('jane@…')` is as personal as the first line.
      const target = errorTarget(msg);
      const forSignature = target === null ? line : `${line}\nLocator: ${this.redact(firstLine(target))}`;
      const infra = isInfraFailure(line);
      // Infra only when every failing attempt was: an app failure on attempt 1 followed by a
      // crashed worker on attempt 2 keeps the app failure, its signature and its cluster.
      if (!(infra && this.appFailed.has(key))) {
        rec.errorSignature = errorSignature(forSignature);
        rec.errorHead = errorHead(line);
        if (infra) rec.category = 'infra';
        else { delete rec.category; this.appFailed.add(key); }
      }
    }
    if (!this.vetoed.has(rec)) {
      const veto = attemptVeto(result, (m) => this.redact(firstLine(m)));
      if (veto) this.vetoed.set(rec, veto);
    }
    // An expected outcome (including test.fail() cases) is not a failure to cluster.
    if (rec.outcome === 'expected') { rec.errorSignature = null; rec.errorHead = null; }
    // Only an unexpected failure is set aside as infra; a retry-to-pass stays a flaky event.
    if (rec.outcome !== 'unexpected') delete rec.category;
    // Attachments are listed for failed tests only (not flaky, expected or infra ones).
    if ((rec.outcome !== 'unexpected' || rec.category === 'infra') && rec.attachments) {
      for (const ref of rec.attachments) {
        const body = this.bodies.get(ref);
        if (body !== undefined) { this.bodyBytes -= Buffer.byteLength(body); this.bodies.delete(ref); }
      }
      delete rec.attachments;
    }
    // A test.fail() case that passed is unexpected but carries no error object.
    if (rec.outcome === 'unexpected' && !rec.errorSignature && result.status === 'passed') {
      rec.errorHead = 'Expected to fail, but passed';
      rec.errorSignature = errorSignature(rec.errorHead);
    }
    this.tests.set(key, rec);
  }

  /**
   * M4-S07: cap the history after this run is in it, so the analysis reads the capped file.
   * Never below the runs read for the report. A failure leaves the file as it was.
   */
  private prune(store: HistoryStore, minRuns: number): void {
    const { maxRuns, maxBytes } = this.historyCaps;
    try {
      const r = store.prune({ maxRuns, maxBytes, minRuns });
      if (!r) return;
      const caps = [maxRuns && `history.maxRuns ${maxRuns}`, maxBytes && `history.maxBytes ${maxBytes}`].filter(Boolean).join(', ');
      const floor = r.overFloor ? `; kept ${r.runsAfter} runs, the runs the report reads, above the cap` : '';
      console.error(`[playnium] history pruned: ${r.runsBefore} → ${r.runsAfter} runs, ${mb(r.bytesBefore)} → ${mb(r.bytesAfter)} MB (${caps})${floor}`);
    } catch (e) {
      console.error(`[playnium] could not prune the history, left as it was: ${(e as Error).message}`);
    }
  }

  async onEnd(result: FullResult): Promise<{ status?: FullResult['status'] } | undefined> {
    const tests = [...this.tests.values()];
    const totals = { passed: 0, failed: 0, flaky: 0, skipped: 0, quarantined: 0 };
    for (const t of tests) {
      if (t.outcome === 'expected') totals.passed++;
      else if (t.outcome === 'unexpected' && this.quarantined.has(t.id)) totals.quarantined++;
      else if (t.outcome === 'unexpected') totals.failed++;
      else if (t.outcome === 'flaky') totals.flaky++;
      else totals.skipped++;
    }
    // Under `playwright merge-reports` onBegin runs at merge time; Playwright's result knows
    // when the run itself (its first shard) started.
    const startedAt = result.startTime instanceof Date && !Number.isNaN(result.startTime.getTime()) ? result.startTime : this.startedAt;
    const name = namedRunId();
    const named = name !== undefined;
    const run: RunRecord = {
      runId: name ?? `${startedAt.toISOString().replace(/[:.]/g, '-')}-${Math.random().toString(36).slice(2, 7)}`,
      startedAt: startedAt.toISOString(),
      durationMs: result.duration,
      git: gitInfo(this.rootDir),
      ci: ciInfo(),
      totals,
      tests,
    };

    const store = new HistoryStore(this.opts.historyFile);
    // Attachment references are for this run's report only: nothing reads them back from
    // history (security rule 8), and they would grow every line (P-8).
    // Only a named run can already be there: a generated id never repeats (M4-S01).
    const stored = named ? findRun(this.opts.historyFile, run.runId) : undefined;
    if (!stored) store.append({ ...run, tests: tests.map(({ attachments: _, unawaited: __, ...t }) => t) });
    // A line a newer reporter wrote may not mean what it seems to: not compared.
    const differing = stored && (stored.schema ?? 0) <= HISTORY_SCHEMA ? differingTests(stored, run) : [];
    // Ready-to-release needs the last RELEASE_AFTER_RUNS runs even when the window is shorter.
    const readRuns = Math.max(this.opts.window, RELEASE_AFTER_RUNS);
    this.prune(store, readRuns);
    const read = store.read(readRuns);
    const runs = read.slice(-this.opts.window);
    const skippedNewer = store.skippedNewer;
    const scores = flakeScores(runs, this.opts.window);
    // The last stored line need not be this run (M4-S15): a replay is not appended, and another
    // run can write its line after ours. So this run comes from memory, the others from history.
    // Quarantined failures are listed in their own section, not clustered with real ones.
    const current = { ...run, tests: tests.filter((t) => !this.quarantined.has(t.id)) };
    const clusters = failureClusters([...runs.filter((r) => r.runId !== run.runId), current], this.opts.window);
    const quarantine = quarantineReport(read, this.quarantined, scores, run);
    const { passRates } = summary(runs);
    const infra = infraFailures(run);

    const unawaited = tests.flatMap((t) => (t.unawaited ?? []).map((u) => ({ test: t.title, file: t.file.split(sep).join('/'), project: t.project, ...(t.repeatEachIndex === undefined ? {} : { repeatEachIndex: t.repeatEachIndex }), ...u })));
    // Before anything is written: every output shows this decision (M4-S13).
    const didNotRun = result.status !== 'passed' ? (this.suite?.allTests?.() ?? []).filter(notRun).length : 0;
    const gateArgs = { status: result.status, gate: this.quarantineGate, quarantined: this.quarantined, tests, failOnFlakyTests: this.failOnFlakyTests, globalErrors: this.globalErrors, didNotRun, vetoed: this.vetoed };
    const runErrors = { count: this.globalErrors, first: this.firstGlobalError };
    const decision = decide({ ...gateArgs, unawaited: unawaited.length, unawaitedPolicy: this.opts.unawaited });
    const outDir = this.outDir;
    mkdirSync(outDir, { recursive: true });
    // Playnium's own markdown, shown inline under its failed test, redacted like every other
    // text the report shows. Read now, not stored: history keeps references.
    const inline = collectInline(tests, (ref) => {
      const text = ref.path ? readSmall(resolve(outDir, ref.path)) : this.bodies.get(ref);
      // Whole text, not line by line: "Bearer" and its token can sit on two lines.
      return text == null ? null : this.redact(text);
    });
    const reportDir = relative(this.rootDir, outDir).split(sep).join('/');
    writeFileSync(join(outDir, 'index.html'), renderHtml({ decision, latest: run, runs, scores, clusters, passRates, runErrors, replay: !!stored, infra, inline, reportDir, quarantine }), 'utf8');
    // GitHub Actions sets GITHUB_STEP_SUMMARY for every step: the block shows on the run page
    // (M4-S05). PLAYNIUM_REPORT_URL, if you set it, links the full report.
    const stepSummary = process.env.GITHUB_STEP_SUMMARY;
    if (stepSummary) writeGithubSummary(stepSummary, () => githubSummary({ decision, latest: run, runs, scores, clusters, runErrors, replay: !!stored, infra, window: this.opts.window, reportUrl: process.env.PLAYNIUM_REPORT_URL }));
    writeFileSync(join(outDir, 'summary.json'), JSON.stringify({ run: run.runId, decision: { inputStatus: decision.inputStatus, effectiveStatus: decision.effectiveStatus, reasons: decision.reasons }, totals, flakyInHistory: scores.filter((s) => s.score > 0).length, infra: infra.length, clusters: clusters.map((c) => ({ clusterId: clusterId(c.signature), head: c.head, locator: signatureTarget(c.signature), count: c.count })), unawaited, quarantine: { active: this.quarantined.size, failed: quarantine.failed, readyToRelease: quarantine.readyToRelease, suggested: quarantine.suggested.map((s) => s.id), unknown: quarantine.unknown } }, null, 2));
    // Only the vetoes keep this run red: worth saying, since every failing test is quarantined.
    const vetoes = !shouldPass(gateArgs) && shouldPass({ ...gateArgs, vetoed: new Map() }) ? [...this.vetoed].filter(([t]) => t.outcome === 'unexpected' || (this.failOnFlakyTests && t.outcome === 'flaky')) : [];

    if (this.opts.stdout) {
      const flakyN = scores.filter((s) => s.score > 0).length;
      console.log(`\n[playnium] ${totals.passed} passed, ${totals.failed} failed, ${totals.flaky} flaky, ${totals.skipped} skipped${this.quarantined.size ? `, ${totals.quarantined} quarantined` : ''} · ${flakyN} flaky in history · ${clusters.length} failure cluster${clusters.length === 1 ? '' : 's'}${infra.length ? ` · ${infra.length} infrastructure failure${infra.length === 1 ? '' : 's'}` : ''}`);
      if (decision.effectiveStatus !== 'passed' || decision.override) console.log(`[playnium] ${decisionText(decision)}`);
      // Says how much history the scores rest on: in CI, 1 means the cache was not restored.
      if (stored) console.log(`[playnium] run ${run.runId} is already in the history (PLAYNIUM_RUN_ID): not appended again; trends include any run recorded since`);
      console.log(`[playnium] ${runs.length === this.opts.window ? `${runs.length}+ runs in history (the last ${runs.length} analyzed)` : `${runs.length} run${runs.length === 1 ? '' : 's'} in history`}${skippedNewer ? ` · skipped ${skippedNewer} line${skippedNewer === 1 ? '' : 's'} written by a newer @playnium/reporter` : ''}`);
      if (unawaited.length) {
        console.log(`[playnium] ${unawaited.length} assertion${unawaited.length === 1 ? '' : 's'} nobody awaited${this.opts.unawaited === 'error' ? ' (unawaited: \'error\': the run fails)' : ''}: ${unawaited.slice(0, 5).map((u) => `${u.assertion} at ${u.location}`).join('; ')}${unawaited.length > 5 ? '; …' : ''}`);
      }
      const q = [quarantine.readyToRelease.length ? `${quarantine.readyToRelease.length} ready to release` : '', quarantine.suggested.length ? `${quarantine.suggested.length} suggested` : '', quarantine.unknown.length ? `${quarantine.unknown.length} not in recent history` : ''].filter(Boolean);
      if (q.length) console.log(`[playnium] quarantine: ${q.join(' · ')} (see the report)`);
      console.log(`[playnium] report: ${join(outDir, 'index.html')}`);
    }
    if (differing.length) console.error(`[playnium] run ${run.runId} is already in the history with different results (${differing.length === 1 ? '1 test differs' : `${differing.length} tests differ`}, first: ${printable(differing[0]!)}). The stored run is kept, so scores and trends do not count this one. Give a run with new results its own PLAYNIUM_RUN_ID`);
    // Said whatever `stdout` is: the exit code changes here.
    if (decision.override === 'passed') console.error(`[playnium] every failure is a quarantined test (${decision.counts.quarantine_applied}): the run passes (quarantine.gate)`);
    if (vetoes.length) {
      const shown = vetoes.slice(0, 5).map(([t, why]) => `\n[playnium]   ${printable(t.id)}: ${why.text}`).join('');
      console.error(`[playnium] every failure is a quarantined test, but quarantine does not excuse ${vetoes.length === 1 ? 'this one' : 'these'}, so the run still fails:${shown}${vetoes.length > 5 ? `\n[playnium]   and ${vetoes.length - 5} more` : ''}`);
    }
    return decision.override ? { status: decision.override } : undefined;
  }
}

// Playwright's own rule (`didNotRun`, runner/lastRun.ts): skipped, not interrupted, and either
// never given a result (a project whose dependency failed, max failures reached) or not
// skipped on purpose (the rest of a serial group, tests after a failed beforeAll).
function notRun(test: TestCase): boolean {
  if (test.outcome() !== 'skipped') return false;
  if (test.results.some((r) => r.status === 'interrupted')) return false;
  return test.results.length === 0 || test.expectedStatus !== 'skipped';
}

// Read once per run. Missing: nothing quarantined. Unreadable or malformed: nothing quarantined
// either (a broken file must not hide a real failure), said once on stderr.
function readQuarantine(file: string): Map<string, QuarantineEntry> {
  let text: string;
  try { text = readFileSync(file, 'utf8'); } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') console.error(`[playnium] quarantine: cannot read ${file} (${(e as Error).message}); nothing is quarantined this run`);
    return new Map();
  }
  const { entries, error } = parseQuarantine(text);
  if (error) console.error(`[playnium] quarantine: ${file}: ${error}; nothing is quarantined this run`);
  return entries;
}
