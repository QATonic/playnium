// M1-S07 manual bench (X-S03 will run benches like this one): the reporter-side cost of
// tracking assertions nobody awaited. Run from packages/reporter:
//   node --import tsx bench/unawaited.bench.ts
// Per step event: one string compare, and for `expect` steps a Set add/delete. Per attempt:
// take() over that attempt's still-open steps (none in a suite that awaits everything).
import { UnawaitedSteps } from '../src/unawaited.js';

const N = 20_000;
const ATTEMPTS = 100;
const runs: Array<{ step: number; take: number }> = [];
for (let r = 0; r < 15; r++) {
  const s = new UnawaitedSteps();
  const results = Array.from({ length: ATTEMPTS }, () => ({}));
  const steps = Array.from({ length: N }, (_, i) => ({ category: i % 3 === 0 ? 'pw:api' : 'expect', title: 'Expect "toBe"', location: { file: '/x/a.spec.ts', line: i, column: 1 } }));
  let t0 = process.hrtime.bigint();
  // Every 50th assertion is left open, so take() has work to do.
  for (let i = 0; i < N; i++) { const res = results[i % ATTEMPTS]!; s.begin(res, steps[i] as never); if (i % 50) s.end(res, steps[i] as never); }
  const step = Number(process.hrtime.bigint() - t0) / 1e3 / N;
  t0 = process.hrtime.bigint();
  for (const res of results) s.take(res, '/x');
  runs.push({ step, take: Number(process.hrtime.bigint() - t0) / 1e3 / ATTEMPTS });
}
const median = (xs: number[]) => xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
console.log('| measure | median of 15 runs |\n|---|---|');
console.log(`| per step event (begin + end) | ${median(runs.map((r) => r.step)).toFixed(3)} µs |`);
console.log(`| take() per attempt, ${N / 50 / ATTEMPTS} open steps each | ${median(runs.map((r) => r.take)).toFixed(3)} µs |`);
