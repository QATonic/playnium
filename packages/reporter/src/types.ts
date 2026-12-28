import type { UnawaitedAssertion } from './unawaited.js';

export type Status = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
export type Outcome = 'expected' | 'unexpected' | 'flaky' | 'skipped';

export interface TestRecord {
  /**
   * Stable id: project + file + title path. The same for every `--repeat-each` repetition, and
   * on every OS: the file part is `/`-separated (M4-S17).
   */
  id: string;
  /**
   * Which `--repeat-each` repetition this record is (0-based), set only when the project
   * repeats its tests (M4-S10). Each repetition is its own record; flake scoring reads the
   * repetitions of one run as extra samples of one test.
   */
  repeatEachIndex?: number;
  title: string;
  /** Relative to the Playwright config's folder, `/`-separated on every OS. */
  file: string;
  project: string;
  outcome: Outcome;
  /** Status of each attempt, in order. */
  attempts: Status[];
  durationMs: number;
  /** Normalized error signature of the last failing attempt, if any. */
  errorSignature: string | null;
  /** First line of the error after redaction, for display. */
  errorHead: string | null;
  /**
   * `'infra'`: the test failed because the environment did (browser launch, missing
   * executable, crashed worker). Skipped by flake scoring and clustering. Set only on an
   * unexpected outcome.
   */
  category?: 'infra';
  /**
   * Attachments of each failing attempt (M4-S04): references only, never bodies. Set on the
   * latest run's unexpected, non-infra failures, the tests the report lists; not written to
   * history.
   */
  attachments?: AttachmentRef[];
  /**
   * Assertions still running when an attempt ended: nobody awaited them (M1-S07). Set on the
   * latest run's records for the report; not written to history.
   */
  unawaited?: UnawaitedAssertion[];
}

export interface AttachmentRef {
  /** The attempt it came from, 0-based. */
  attempt: number;
  name: string;
  contentType: string;
  /**
   * Relative to the report folder, `/`-separated (`../test-results/…/trace.zip`). Absent when
   * Playwright kept the attachment in memory, or the file is on another drive.
   */
  path?: string;
}

/** Errors Playwright reported outside any test: the web server, global setup, no tests found (M4-S14). */
export interface RunErrors {
  count: number;
  /** The first one's headline, redacted; empty when it had no text. */
  first: string;
}

export interface RunRecord {
  /**
   * History line format: 1 since M4-S09, set by `HistoryStore.append`. Absent on lines written
   * before versioning (read as 0, same shape). `read` skips lines from a newer schema.
   */
  schema?: number;
  runId: string;
  startedAt: string; // ISO
  durationMs: number;
  /** `dirty`: tracked files had uncommitted changes. Absent when git could not tell. */
  git?: { branch?: string; sha?: string; dirty?: boolean };
  ci?: { provider?: string; buildId?: string };
  /** `failed` leaves out quarantined tests; `quarantined` counts those that failed (M4-S02; absent before). */
  totals: { passed: number; failed: number; flaky: number; skipped: number; quarantined?: number };
  tests: TestRecord[];
}

export interface FlakeScore {
  id: string;
  title: string;
  file: string;
  project: string;
  /**
   * 0..1: share of the runs seen where the test needed a retry to pass, or flipped outcome
   * against its previous run of the same commit, both clean. Infra failures are not runs seen.
   */
  score: number;
  /** Last N outcomes, oldest → newest, as a compact string: ✓ ✗ ~ (flaky) · (skipped). */
  trend: string;
  runsSeen: number;
}

export interface FailureCluster {
  signature: string;
  head: string;
  /**
   * Failing records in the latest run: under `--repeat-each`, each failing repetition counts,
   * so `count` can exceed `tests.length` (M4-S10).
   */
  count: number;
  /** Each failing test once, whatever its number of failing repetitions. */
  tests: { id: string; title: string; file: string }[];
  /** Runs in which this cluster appeared, newest first. */
  runs: string[];
}
