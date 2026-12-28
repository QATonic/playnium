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
const veto = (a: unknown) => attemptVeto(a as never, (t) => t)?.text ?? null;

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
  const r = attemptVeto(attempt(['browserType.launch: token=\u001b[31mabc\u0007\nsecond line']) as never, (t) => t.replace('abc', '***'))?.text;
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
    return { status: end?.status, said: said.join('\n'), history: readFileSync(join(dir, '.playnium', 'history.jsonl'), 'utf8'), summary: JSON.parse(readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8')) as Record<string, unknown> };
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

// M4-S12: hooks, in the step tree Playwright 1.50 and 1.63 both report (recorded in the story).
type Step = { category: string; title: string; error?: { message: string }; steps: Step[] };
const step = (category: string, title: string, error?: string, steps: Step[] = []): Step => ({ category, title, ...(error ? { error: err(error) } : {}), steps });
const tree = ({ before = [], after = [], cleanup = [], body = [] }: Partial<Record<'before' | 'after' | 'cleanup' | 'body', Step[]>>): Step[] => {
  const root = (title: string, steps: Step[]) => step('hook', title, steps.find((s) => s.error)?.error!.message, steps);
  return [root('Before Hooks', before), ...body, root('After Hooks', after), root('Worker Cleanup', cleanup)];
};
const withSteps = (parts: Parameters<typeof tree>[0], ...messages: string[]) => ({ ...failing(...(messages.length ? messages : ['boom'])), steps: tree(parts) });

test('shared hooks veto: beforeAll, afterAll, worker-fixture teardown', () => {
  assert.equal(veto(withSteps({ before: [step('hook', 'beforeAll hook', 'boom')] })), 'shared hook failed: beforeAll hook');
  assert.equal(veto(withSteps({ after: [step('hook', 'afterAll hook', 'boom')] })), 'shared hook failed: afterAll hook');
  assert.equal(veto(withSteps({ cleanup: [step('fixture', 'Fixture "tenant"', 'boom')] })), 'shared hook failed: Worker Cleanup');
});

test('a hook or modifier whose title does not say what it is vetoes: its origin cannot be told', () => {
  assert.equal(veto(withSteps({ after: [step('hook', 'delete the tenant', 'boom')] })), 'shared hook failed: delete the tenant');
  assert.equal(veto(withSteps({ before: [step('hook', 'skip modifier', 'boom')] })), 'shared hook failed: skip modifier');
});

test('a boxed fixture has no step, so a root that failed alone vetoes, and the reason does not blame a hook', () => {
  for (const root of ['Before Hooks', 'After Hooks']) {
    assert.equal(veto({ ...failing('boom'), steps: [step('hook', root, 'boom', [step('fixture', 'Fixture "page"')])] }), `a hook or fixture Playwright does not name failed (${root})`);
  }
});

test('beforeEach, afterEach and test fixtures belong to the test: no veto', () => {
  assert.equal(veto(withSteps({ before: [step('hook', 'beforeEach hook', 'boom')] })), null);
  assert.equal(veto(withSteps({ after: [step('hook', 'afterEach hook', 'boom')] })), null);
  assert.equal(veto(withSteps({ after: [step('fixture', 'Fixture "cart"', 'boom')] })), null);
});

test('a failed hook is found behind a failed body, and behind a failed afterEach', () => {
  assert.match(veto(withSteps({ body: [step('expect', 'Expect "toBe"', ORDINARY)], after: [step('hook', 'afterAll hook', 'boom')] }, ORDINARY, 'boom')) ?? '', /afterAll/);
  assert.match(veto(withSteps({ after: [step('hook', 'afterEach hook', 'x'), step('hook', 'afterAll hook', 'boom')] }, 'x', 'boom')) ?? '', /afterAll/);
});

test('hooks that passed do not veto, even with a caught error inside, nor does a test.step with a hook\'s name', () => {
  const caught = step('hook', 'afterAll hook', undefined, [step('test.step', 'inner', 'caught')]);
  assert.equal(veto(withSteps({ after: [caught], body: [step('expect', 'Expect "toBe"', ORDINARY)] }, ORDINARY)), null);
  assert.equal(veto(withSteps({ body: [step('test.step', 'afterAll hook', 'boom')] })), null);
});

test('reporter: a shared-hook failure on any attempt keeps the run red; same-titled tests in other groups do not mix', async () => {
  const hook = withSteps({ after: [step('hook', 'afterAll hook', 'boom')] });
  const r = await run([{ title: 't', suite: 'a', outcome: 'unexpected', attempts: [hook, failing(ORDINARY)] }, { title: 't', suite: 'b', outcome: 'unexpected', attempts: [failing(ORDINARY)] }]);
  assert.equal(r.status, undefined);
  assert.match(r.said, /p::a\.spec\.ts::a › t: shared hook failed: afterAll hook/);
  assert.doesNotMatch(r.said, /::b › t:/);
  // The hook fails on a test that is not why the run failed: a retry-to-pass, without failOnFlakyTests.
  const flaky = await run([{ title: 'f', outcome: 'flaky', attempts: [hook, passed] }, { title: 't', outcome: 'unexpected', attempts: [failing(ORDINARY)] }]);
  assert.equal(flaky.status, 'passed');
});

test('reporter: summary.json keeps every 0.1.0 key and gains decision; history lines have no decision (M4-S13)', async () => {
  const r = await run([{ title: 't', outcome: 'unexpected', attempts: [failing(ORDINARY)] }]);
  const { decision, ...old } = r.summary;
  assert.deepEqual(decision, { inputStatus: 'failed', effectiveStatus: 'passed', reasons: ['quarantine_applied'] });
  assert.match(String(old.run), /^\d{4}-\d\d-\d\dT/);
  assert.deepEqual(old, {
    run: old.run, totals: { passed: 0, failed: 0, flaky: 0, skipped: 0, quarantined: 1 }, flakyInHistory: 0, infra: 0, clusters: [], unawaited: [],
    quarantine: { active: 1, failed: ['p::a.spec.ts::t'], readyToRelease: [], suggested: [], unknown: [] },
  });
  const line = JSON.parse(r.history);
  assert.deepEqual(Object.keys(line).filter((k) => k !== 'ci' && k !== 'git').sort(), ['durationMs', 'runId', 'schema', 'startedAt', 'tests', 'totals']);
  assert.deepEqual(Object.keys(line.tests[0]).sort(), ['attempts', 'durationMs', 'errorHead', 'errorSignature', 'file', 'id', 'outcome', 'project', 'title']);
});

test('reporter: a failed shared hook is a reason for a test that is not quarantined too (M4-S13)', async () => {
  const hook = withSteps({ after: [step('hook', 'afterAll hook', 'boom')] });
  const r = await run([{ title: 't', outcome: 'unexpected', attempts: [hook] }], { ids: [] });
  assert.deepEqual(r.summary.decision, { inputStatus: 'failed', effectiveStatus: 'failed', reasons: ['unexpected_failure', 'hook_failure'] });
  assert.deepEqual((r.summary.clusters as object[]).map((c) => Object.keys(c)), [['clusterId', 'head', 'locator', 'count']]);
});

test('reporter: an excused flaky test is counted the same on stderr and in the decision (M4-S13)', async () => {
  const r = await run([{ title: 't', outcome: 'flaky', attempts: [failing(ORDINARY), passed] }], { failOnFlakyTests: true });
  assert.equal(r.status, 'passed');
  assert.match(r.said, /every failure is a quarantined test \(1\): the run passes/);
  assert.deepEqual((r.summary.decision as { reasons: string[] }).reasons, ['quarantine_applied']);
});
