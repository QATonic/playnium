// X-S08 manual bench (X-S03 will run benches like this one): what gotoReady's React rule costs
// per call in Chromium, once the root is found. It runs once when the page is ready, and on
// each 50 ms poll while it waits. Run from packages/fixtures (needs `playwright install chromium`):
//   node --import tsx bench/frameworkState.bench.ts
import { chromium } from '@playwright/test';
import { FRAMEWORK_STATE } from '../src/frameworkState.js';

const CASES = [
  // A large hydrated page: every boundary is walked to its end.
  { name: '100 boundaries × 50 elements, 800 text separators', boundaries: 100, elements: 50, separators: 800 },
  // The caps: at most 200 boundaries and 20,000 sibling steps per call (here 100,000 elements).
  { name: 'past the caps: 200 boundaries × 500 elements (the walk stops at 20,000 siblings)', boundaries: 200, elements: 500, separators: 0 },
];

const browser = await chromium.launch();
const page = await browser.newPage();
for (const c of CASES) {
  await page.setContent('<div id="root"></div>');
  await page.evaluate(({ boundaries, elements, separators }) => {
    const root = document.getElementById('root')!;
    (root as unknown as Record<string, unknown>)['__reactContainer$b'] = {};
    for (let s = 0; s < separators; s++) root.appendChild(document.createComment(' '));
    for (let b = 0; b < boundaries; b++) {
      root.appendChild(document.createComment('$'));
      for (let i = 0; i < elements; i++) {
        const el = document.createElement('div');
        (el as unknown as Record<string, unknown>)['__reactFiber$b'] = {};
        root.appendChild(el);
      }
      root.appendChild(document.createComment('/$'));
    }
  }, c);
  // The rule is page-side source by design (it is what gotoReady polls); evaluated here as-is.
  const r = (await page.evaluate(`(function () {
    var f = (${FRAMEWORK_STATE});
    var t = [], s;
    for (var k = 0; k < 15; k++) { var a = performance.now(); for (var i = 0; i < 20; i++) s = f(document, window); t.push((performance.now() - a) / 20); }
    t.sort(function (x, y) { return x - y; });
    return { status: s.status, median: t[7] };
  })()`)) as { status: string; median: number };
  console.log(`${c.name}: ${r.median.toFixed(2)} ms per call (median of 15 × 20), ${r.status}`);
}
await browser.close();
