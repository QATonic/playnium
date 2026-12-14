// X-S03: the browser-side budgets from docs/performance.md (P-1, P-6, P-7), against the demo
// server in headless Chromium, with @playnium/fixtures as built (`pnpm bench` builds first).
// Run by `pnpm bench` (scripts/bench/index.mjs), or alone from examples/flaky-demo:
//   node --import tsx bench/browser.bench.ts
// Progress goes to stderr; the last stdout line is the JSON result the runner reads. Every
// wait is on an event (the server's ready line, Playwright's own waits): no sleeps.
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Page } from '@playwright/test';
import { APP_IDLE_DEFAULTS, appIdle, installPlaynium, safeClick } from '@playnium/fixtures';

const here = dirname(fileURLToPath(import.meta.url));
const log = (s: string) => process.stderr.write(`  ${s}\n`);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;
const round = (n: number) => Number(n.toFixed(2));

/** A port nobody is using right now, so the bench never collides with a running demo. */
const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer();
  s.once('error', reject);
  s.listen(0, () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

const port = await freePort();
const base = `http://localhost:${port}`;
const server = spawn(process.execPath, ['--import', 'tsx', 'server.ts'], { cwd: join(here, '..'), env: { ...process.env, PORT: String(port) }, stdio: ['ignore', 'pipe', 'inherit'] });
await new Promise<void>((resolve, reject) => {
  server.once('exit', (code) => reject(new Error(`the demo server exited (${code}) before it was listening`)));
  server.stdout!.on('data', (d: Buffer) => { if (d.toString().includes('listening')) resolve(); });
});

const out: Record<string, unknown> = {};
// Whether the init script is really there: without it P-1 and P-7 would measure nothing.
const instrumented = (page: Page) => page.evaluate(() => (window as unknown as { __playnium?: { __v?: number } }).__playnium?.__v === 1);
let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
try {
  browser = await chromium.launch();
  // P-1: page-load overhead of the init script. The same two marker scripts bracket the place
  // the init script runs in both variants, so the markers cost both the same.
  log('P-1 init script, 20 + 20 interleaved loads of /busy-network');
  const variant = async (instrumented: boolean) => {
    const context = await browser!.newContext();
    const page = await context.newPage();
    await context.addInitScript('window.__benchT0 = performance.now();');
    if (instrumented) await installPlaynium(page);
    await context.addInitScript('window.__benchT1 = performance.now();');
    return { context, page };
  };
  const plain = await variant(false);
  const withScript = await variant(true);
  const load = async (page: Page) => {
    await page.goto(`${base}/busy-network`, { waitUntil: 'load' });
    return page.evaluate(() => {
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming;
      const w = window as unknown as { __benchT0: number; __benchT1: number };
      return { load: nav.loadEventEnd - nav.startTime, script: w.__benchT1 - w.__benchT0 };
    });
  };
  for (let i = 0; i < 3; i++) { await load(plain.page); await load(withScript.page); } // warm-up
  if (await instrumented(plain.page) || !(await instrumented(withScript.page))) throw new Error('P-1: the init script must be on the instrumented page only');
  const a: number[] = [], b: number[] = [], script: number[] = [];
  for (let i = 0; i < 20; i++) {
    a.push((await load(plain.page)).load);
    const w = await load(withScript.page);
    b.push(w.load);
    script.push(w.script);
  }
  await plain.context.close();
  await withScript.context.close();
  out['P-1'] = { time: { value: Math.max(0, round(median(b) - median(a))), unit: 'ms' }, detail: `load ${round(median(b))} vs ${round(median(a))} ms; the script itself ${round(median(script))} ms` };

  // P-6: from the last request that matters (/api/data) finishing to appIdle resolving, with
  // the eval's ignore pattern for the heartbeat poll.
  log('P-6 appIdle latency on /busy-network, 10 loads');
  const latencies: number[] = [];
  for (let i = 0; i < 10; i++) {
    const context = await browser!.newContext();
    const page = await context.newPage();
    await installPlaynium(page);
    let dataDone = 0;
    page.on('requestfinished', (r) => { if (r.url().endsWith('/api/data')) dataDone = performance.now(); });
    await page.goto(`${base}/busy-network`);
    await appIdle(page, { ignore: ['/api/heartbeat'], timeout: 10_000 });
    const idle = performance.now();
    if (!dataDone) throw new Error('appIdle resolved before /api/data finished');
    latencies.push(idle - dataDone);
    await context.close();
  }
  out['P-6'] = { time: { value: round(median(latencies)), unit: 'ms' }, ctx: { quietMs: APP_IDLE_DEFAULTS.quietMs }, detail: `median of 10, quietMs ${APP_IDLE_DEFAULTS.quietMs}` };

  // P-7: safeClick beyond locator.click on a hydrated /hydration, interleaved on one page.
  log('P-7 safeClick overhead on /hydration, 10 pairs');
  const context = await browser.newContext();
  const page = await context.newPage();
  await installPlaynium(page);
  const key = randomUUID();
  await page.goto(`${base}/hydration?key=${key}`);
  await page.request.post(`${base}/api/hydration/release?key=${key}`);
  await page.waitForFunction(() => document.documentElement.getAttribute('data-hydrated') === 'true');
  const button = page.getByRole('button', { name: 'Add item' });
  const time = async (fn: () => Promise<unknown>) => { const t = performance.now(); await fn(); return performance.now() - t; };
  if (!(await instrumented(page))) throw new Error('P-7: the init script is not on the page');
  // Each safeClick must do its full work (probe, click, see the reaction), or P-7 measures a
  // shortcut: a page without Playnium returns at once.
  const checked = async () => { const r = await safeClick(button); if (r.reaction !== 'mutation') throw new Error(`P-7: safeClick saw ${r.reaction}, not the list growing`); };
  await time(() => button.click()); await time(checked); // warm-up
  const plainClicks: number[] = [], safeClicks: number[] = [];
  for (let i = 0; i < 10; i++) {
    plainClicks.push(await time(() => button.click()));
    safeClicks.push(await time(checked));
  }
  const items = await page.locator('#items li').count();
  if (items !== 22) throw new Error(`expected 22 items after 22 clicks, found ${items}: a click did not land`);
  await context.close();
  out['P-7'] = { time: { value: Math.max(0, round(median(safeClicks) - median(plainClicks))), unit: 'ms' }, detail: `safeClick ${round(median(safeClicks))} vs click ${round(median(plainClicks))} ms` };
} finally {
  await browser?.close();
  server.kill();
}
console.log(JSON.stringify(out));
