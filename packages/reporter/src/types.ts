export type Status = 'passed' | 'failed' | 'timedOut' | 'skipped' | 'interrupted';
export type Outcome = 'expected' | 'unexpected' | 'flaky' | 'skipped';

export interface TestRecord {
  /** Stable id: project + file + title path. */
  id: string;
  title: string;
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
}

export interface RunRecord {
  runId: string;
  startedAt: string; // ISO
  durationMs: number;
  git?: { branch?: string; sha?: string };
  ci?: { provider?: string; buildId?: string };
  totals: { passed: number; failed: number; flaky: number; skipped: number };
  tests: TestRecord[];
}

export interface FlakeScore {
  id: string;
  title: string;
  file: string;
  project: string;
  /** 0..1: share of recent runs where the test needed a retry or flipped outcome. */
  score: number;
  /** Last N outcomes, oldest → newest, as a compact string: ✓ ✗ ~ (flaky) · (skipped). */
  trend: string;
  runsSeen: number;
}

export interface FailureCluster {
  signature: string;
  head: string;
  count: number;
  tests: { id: string; title: string; file: string }[];
  /** Runs in which this cluster appeared, newest first. */
  runs: string[];
}
