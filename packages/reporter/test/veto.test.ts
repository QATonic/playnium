import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PlayniumReporter from '../src/index.js';
import { attemptVeto } from '../src/veto.js';

// M4-S11, M4-S12: what quarantine never excuses, whatever the file lists.
const err = (message: string) => ({ message });
const attempt = (messages: string[], extra: Record<string, unknown> = {}) => ({ status: 'failed', errors: messages.map(err), steps: [], ...extra });
const veto = (a: unknown) => attemptVeto(a as never, (t) => t);

const LAUNCH = "browserType.launch: Executable doesn't exist at /x/chrome";
const ORDINARY = 'expect(received).toBe(expected) // Object.is equality';

test('infrastructure failures: launch, connect and worker crash each veto; an ordinary failure does not', () => {
  for (const m of [LAUNCH, 'browserType.connect: WebSocket error: ws://grid refused', 'browserType.connectOverCDP: connect ECONNREFUSED', 'Error: worker process exited unexpectedly (code=3, signal=null)']) {
    assert.match(veto(attempt([m])) ?? '', /^infrastructure failure: /, m);
  }
  assert.equal(veto(attempt([ORDINARY])), null);
  assert.equal(veto(attempt(['locator.click: Timeout 30000ms exceeded.'])), null);
});

test('an infrastructure error is found behind another error of the same attempt', () => {
  assert.match(veto(attempt([ORDINARY, LAUNCH])) ?? '', /infrastructure failure/);
});

test('a passed or skipped attempt vetoes nothing', () => {
  assert.equal(veto({ status: 'passed', errors: [], steps: [] }), null);
  assert.equal(veto({ status: 'skipped', errors: [], steps: [] }), null);
});

test('the reason is one redacted line without control characters', () => {
  const r = attemptVeto(attempt(['browserType.launch: token=\u001b[31mabc\u0007\nsecond line']) as never, (t) => t.replace('abc', '***'));
  assert.equal(r, 'infrastructure failure: browserType.launch: token=***');
});

// The whole reporter on fake Playwright objects: retries, repetitions and the exit status.
type Attempt = { status: string; errors: { message: string }[]; steps: unknown[] };
const passed: Attempt = { status: 'passed', errors: [], steps: [] };
async function run(specs: Array<{ title: string; attempts: Attempt[]; outcome: string; suite?: string; repeatEachIndex?: number }>, { quarantine = {}, failOnFlakyTests = false, ids }: { quarantine?: object; failOnFlakyTests?: boolean; ids?: string[] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-veto-'));
  const said: string[] = [];
  const original = console.error;
  console.error = (...a: unknown[]) => void said.push(a.join(' '));
  try {
    const id = (s: { title: string; suite?: string }) => `p::a.spec.ts::${s.suite ? `${s.suite} › ` : ''}${s.title}`;
    mkdirSync(join(dir, '.playnium'));
    writeFileSync(join(dir, '.playnium', 'quarantine.json'), JSON.stringify(Object.fromEntries((ids ?? specs.map(id)).map((i) => [i, { since: '2026-12-01T00:00:00.000Z', reason: 'r' }]))));
    const reporter = new PlayniumReporter({ stdout: false, quarantine });
    reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir, failOnFlakyTests } as never, { allTests: () => [] } as never);
    for (const s of specs) {
      const t = {
        title: s.title, location: { file: join(dir, 'a.spec.ts'), line: 1, column: 1 }, repeatEachIndex: s.repeatEachIndex ?? 0,
        parent: { project: () => ({ name: 'p', repeatEach: s.repeatEachIndex === undefined ? 1 : 2 }) },
        titlePath: () => ['', 'p', 'a.spec.ts', ...(s.suite ? [s.suite] : []), s.title], outcome: () => s.outcome,
      };
      for (const a of s.attempts) reporter.onTestEnd(t as never, { startTime: new Date(), duration: 1, attachments: [], error: a.errors[0], ...a } as never);
    }
    const end = await reporter.onEnd({ status: 'failed', startTime: new Date(), duration: 1 } as never);
    return { status: end?.status, said: said.join('\n'), history: readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8') };
  } finally {
    console.error = original;
    rmSync(dir, { recursive: true, force: true });
  }
}
const failing = (...m: string[]) => attempt(m) as Attempt;

test('reporter: a quarantined ordinary failure passes the run, an infrastructure failure does not and is named', async () => {
  assert.equal((await run([{ title: 't', outcome: 'unexpected', attempts: [failing(ORDINARY)] }])).status, 'passed');
  const r = await run([{ title: 't', outcome: 'unexpected', attempts: [failing(LAUNCH)] }]);
  assert.equal(r.status, undefined);
  assert.match(r.said, /quarantine does not excuse[\s\S]*p::a\.spec\.ts::t[\s\S]*infrastructure failure: browserType\.launch/);
  assert.doesNotMatch(r.history, /veto|infrastructure failure/, 'history lines do not change');
});

test('reporter: mixed attempts are not excused, in either order', async () => {
  for (const attempts of [[failing(LAUNCH), failing(ORDINARY)], [failing(ORDINARY), failing(LAUNCH)]]) {
    assert.equal((await run([{ title: 't', outcome: 'unexpected', attempts }])).status, undefined);
  }
});

test('reporter: one repetition with an infrastructure failure is enough', async () => {
  const r = await run([
    { title: 't', outcome: 'unexpected', repeatEachIndex: 0, attempts: [failing(LAUNCH)] },
    { title: 't', outcome: 'unexpected', repeatEachIndex: 1, attempts: [failing(ORDINARY)] },
  ]);
  assert.equal(r.status, undefined);
});

test('reporter: a retry-to-pass after an infrastructure failure counts only with failOnFlakyTests', async () => {
  const flaky = { title: 'f', outcome: 'flaky', attempts: [failing(LAUNCH), passed] };
  const ordinary = { title: 't', outcome: 'unexpected', attempts: [failing(ORDINARY)] };
  assert.equal((await run([flaky, ordinary])).status, 'passed', 'the flaky test is not why the run failed');
  assert.equal((await run([flaky, ordinary], { failOnFlakyTests: true })).status, undefined);
});

test('reporter: nothing is said when quarantine would not have passed the run anyway', async () => {
  const infra = { title: 't', outcome: 'unexpected', attempts: [failing(LAUNCH)] };
  assert.doesNotMatch((await run([infra], { quarantine: { gate: false } })).said, /does not excuse/);
  assert.doesNotMatch((await run([infra, { title: 'new', outcome: 'unexpected', attempts: [failing(ORDINARY)] }], { ids: ['p::a.spec.ts::t'] })).said, /does not excuse/);
});
