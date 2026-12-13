import type { TestRecord } from './types.js';

/**
 * One record's outcome from the runs of it (one per TestCase; more than one only when a
 * shard job was re-run and both blobs were merged). The latest run decides, except that a
 * pass after an earlier failure is a flake, as a retry-to-pass is (human decision, M4-S01).
 */
export function combinedOutcome(runs: Array<{ start: number; outcome: TestRecord['outcome'] }>): TestRecord['outcome'] {
  const ordered = [...runs].sort((a, b) => a.start - b.start);
  const latest = ordered.at(-1)!;
  const failedBefore = ordered.slice(0, -1).some((r) => r.outcome === 'unexpected' || r.outcome === 'flaky');
  return latest.outcome === 'expected' && failedBefore ? 'flaky' : latest.outcome;
}
