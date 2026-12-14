// X-S03: the reporter's budgets from docs/performance.md (P-2, P-3, P-4, P-5, P-8). Run by
// `pnpm bench` (scripts/bench/index.mjs), or alone from packages/reporter:
//   node --import tsx bench/budgets.bench.ts
// Progress goes to stderr; the last stdout line is the JSON result the runner reads. Imports
// from src: renderHtml is internal, and it is the same code dist ships.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PlayniumReporter, { HistoryStore, errorSignature, failureClusters, flakeScores, summary } from '../src/index.js';
import { renderHtml } from '../src/html.js';
import type { RunRecord } from '../src/types.js';

const here = dirname(fileURLToPath(import.meta.url));
const TESTS = 5_000;
const log = (s: string) => process.stderr.write(`  ${s}\n`);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
const ms = () => Number(process.hrtime.bigint()) / 1e6;

// The error corpus (test/fixtures/errors.txt): real Playwright message shapes.
const corpus = readFileSync(join(here, '..', 'test', 'fixtures', 'errors.txt'), 'utf8').replace(/\r\n/g, '\n')
  .split('\n== ').slice(1).map((e) => e.slice(e.indexOf('\n') + 1).trim()).filter(Boolean);

// 5,000 tests in 40 files of a realistic suite, with ids of a typical length
// (chromium::tests/checkout-7.spec.ts::cart › applies coupon code 1234), 10% failing with a
// corpus error, a screenshot and a trace; 5% flaky (failed, then passed on retry).
function suite(dir: string) {
  const project = { name: 'chromium', repeatEach: 1 };
  return Array.from({ length: TESTS }, (_, i) => {
    const file = join(dir, 'tests', `checkout-${i % 40}.spec.ts`);
    const title = `applies coupon code ${i}`;
    const kind = i % 20 === 0 ? 'flaky' : i % 10 === 5 ? 'unexpected' : 'expected';
    const test = {
      title, location: { file, line: 1 + (i % 300), column: 3 }, repeatEachIndex: 0,
      parent: { project: () => project }, titlePath: () => ['', 'chromium', file, 'cart', title], outcome: () => kind,
    };
    const failed = (attempt: number) => ({
      status: 'failed', startTime: new Date(Date.now() + attempt), duration: 900, errors: [], error: { message: corpus[i % corpus.length]! },
      attachments: [
        { name: 'screenshot', contentType: 'image/png', path: join(dir, 'test-results', `t${i}-retry${attempt}`, 'test-failed-1.png') },
        { name: 'trace', contentType: 'application/zip', path: join(dir, 'test-results', `t${i}-retry${attempt}`, 'trace.zip') },
      ],
    });
    const passed = (attempt: number) => ({ status: 'passed', startTime: new Date(Date.now() + attempt), duration: 120 + (i % 50), errors: [], attachments: [] });
    const results = kind === 'expected' ? [passed(0)] : kind === 'flaky' ? [failed(0), passed(1)] : [failed(0), failed(1)];
    return { test, results };
  });
}

/** Feeds one run through a fresh reporter; returns per-call times and the reporter. */
function feed(dir: string) {
  const reporter = new PlayniumReporter({ stdout: false, outputDir: join(dir, 'report'), historyFile: join(dir, 'history.jsonl'), history: { maxRuns: 0, maxBytes: 0 } });
  reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, { allTests: () => [] } as never);
  const times: number[] = [];
  for (const { test, results } of suite(dir)) {
    for (const result of results) {
      const t = ms();
      reporter.onTestEnd(test as never, result as never);
      times.push(ms() - t);
    }
  }
  return { reporter, times };
}

const out: Record<string, unknown> = {};
const dir = mkdtempSync(join(tmpdir(), 'playnium-bench-'));
try {
  // P-2: onTestEnd per call. One warm-up run, then the measured one.
  log('P-2 onTestEnd, 5,000 tests');
  feed(mkdtempSync(join(dir, 'warm-')));
  const { reporter, times } = feed(dir);
  out['P-2'] = { time: { value: median(times), unit: 'ms' }, detail: `p95 ${pct(times, 0.95).toFixed(3)} ms, ${times.length} calls` };

  // P-8: the history line this run appends, per 100 tests.
  await reporter.onEnd({ status: 'failed', startTime: new Date(), duration: 1000 } as never);
  const line = readFileSync(join(dir, 'history.jsonl'), 'utf8').trim().split('\n').pop()!;
  const run = JSON.parse(line) as RunRecord;
  out['P-8'] = { size: { value: Buffer.byteLength(line) / (TESTS / 100), unit: 'B' }, detail: `typical names, 10% failing; ${(Buffer.byteLength(line) / 1e6).toFixed(2)} MB per run` };

  // P-3: renderHtml at 5,000 tests, with 20 runs of history, as onEnd calls it.
  log('P-3 renderHtml, 5,000 tests, 20 runs');
  const runs: RunRecord[] = Array.from({ length: 20 }, (_, r) => ({ ...run, runId: `run-${r}`, tests: run.tests.map((t, i) => ((i + r) % 37 === 0 ? { ...t, outcome: 'unexpected' as const } : t)) }));
  const scores = flakeScores(runs, 20);
  const clusters = failureClusters(runs, 20);
  const { passRates } = summary(runs);
  const html: number[] = [];
  let bytes = 0;
  for (let k = 0; k < 5; k++) {
    const t = ms();
    const page = renderHtml({ latest: runs[19]!, runs, scores, clusters, passRates });
    html.push(ms() - t);
    bytes = Buffer.byteLength(page);
  }
  out['P-3'] = { time: { value: median(html), unit: 'ms' }, size: { value: bytes, unit: 'B' }, detail: `median of 5, ${clusters.length} clusters` };

  // P-4: read(20) on a 50 MB history of 200 runs × 1,300 tests.
  log('P-4 HistoryStore.read(20), 50 MB');
  const big = join(dir, 'big.jsonl');
  const runLine = (i: number) => JSON.stringify({ schema: 1, runId: `run-${i}`, startedAt: '2026-12-14T00:00:00.000Z', durationMs: 1000, totals: { passed: 1300, failed: 0, flaky: 0, skipped: 0 },
    tests: Array.from({ length: 1300 }, (_, t) => ({ id: `chromium::tests/area${t % 40}.spec.ts::suite › test ${t}`, title: `test ${t}`, file: `tests/area${t % 40}.spec.ts`, project: 'chromium', outcome: 'expected', attempts: ['passed'], durationMs: 120 + t })) });
  writeFileSync(big, Array.from({ length: 200 }, (_, i) => runLine(i)).join('\n') + '\n');
  const store = new HistoryStore(big);
  const reads = Array.from({ length: 15 }, () => { const t = ms(); store.read(20); return ms() - t; });
  out['P-4'] = { time: { value: median(reads), unit: 'ms' }, detail: `median of 15, ${(Buffer.byteLength(readFileSync(big)) / 1e6).toFixed(1)} MB` };

  // P-5: errorSignature over the corpus, 10,000 calls per batch.
  log('P-5 errorSignature, 15 × 10,000 calls');
  const batches = Array.from({ length: 15 }, () => {
    const t = ms();
    for (let i = 0; i < 10_000; i++) errorSignature(corpus[i % corpus.length]!);
    return ((ms() - t) * 1000) / 10_000;
  });
  out['P-5'] = { time: { value: median(batches), unit: 'µs' }, detail: `median of 15 batches, ${corpus.length}-entry corpus` };
} finally {
  rmSync(dir, { recursive: true, force: true });
}
console.log(JSON.stringify(out));
