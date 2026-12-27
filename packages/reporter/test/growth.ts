import assert from 'node:assert/strict';

// A complexity check for the reporter's text scanners (redact, errorSignature), in place of a
// wall-clock limit: one failed the gate on a busy machine (X-S10), because a limit measures
// the machine as much as the code. Absolute cost is the benchmark harness's (X-S03).
//
// One pair of samples times the short input STEP times, then an input STEP times longer once:
// the same number of characters, so the pair's ratio is about 1 for linear code and about
// STEP for quadratic code (less when linear work dilutes it). The two halves of a pair run
// back to back, so they share the machine's load and the core's speed; the median of SAMPLES
// pairs drops the pairs a burst of load or a core switch landed in. Sublinear (an input cut
// to a cap) reads as below 1, and passes.
//
// Blind spots: quadratic work is caught only once it is a large enough share of the cost at
// SHORT characters, and only on a shape that triggers it. Each caller keeps a no-op proof:
// the guard must fail on the quadratic code it replaced.
const SHORT = 1000;
const STEP = 8;
const SAMPLES = 7;
const MAX_GROWTH = 3;
// False failures are what made the old guard a P0, so a shape fails only if every
// measurement exceeds MAX_GROWTH. Quadratic code does that every time.
const MEASUREMENTS = 3;

/** The median ratio of time per character, an input STEP times longer against a short one. */
export function growth(fn: (input: string) => unknown, shape: (n: number) => string): number {
  const short = shape(SHORT);
  const long = shape(SHORT * STEP);
  fn(short);
  fn(long); // warm up: compile the regexes before timing anything
  const ratios: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    let started = performance.now();
    for (let j = 0; j < STEP; j++) fn(short);
    const shortTime = performance.now() - started;
    started = performance.now();
    fn(long);
    ratios.push((performance.now() - started) / shortTime);
  }
  return ratios.sort((a, b) => a - b)[SAMPLES >> 1]!;
}

/** Throws (message: "… superlinear") unless `fn` scales about linearly on every shape. */
export function assertLinear(fn: (input: string) => unknown, shapes: Record<string, (n: number) => string>): void {
  for (const [name, shape] of Object.entries(shapes)) {
    const seen: number[] = [];
    for (let m = 0; m < MEASUREMENTS; m++) {
      seen.push(growth(fn, shape));
      if (seen.at(-1)! < MAX_GROWTH) break;
    }
    const ratios = seen.map((r) => r.toFixed(1)).join(', ');
    assert.ok(seen.at(-1)! < MAX_GROWTH, `${name}: ${STEP}x longer input costs ${ratios}x the time per character (limit ${MAX_GROWTH}x): superlinear`);
  }
}
