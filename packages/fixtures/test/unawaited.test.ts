import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trackExpect, beginUnawaited, endUnawaited, callSite, renderUnawaitedReport, unawaitedMessage } from '../src/unawaited.js';

// A stand-in for Playwright's expect: sync matchers return undefined, async ones a promise the
// test controls. `not` is a nested matcher object, as in Playwright.
function fakeExpect() {
  const gates: Array<{ resolve: (v?: unknown) => void; reject: (e: unknown) => void }> = [];
  const pending = () => new Promise((resolve, reject) => { gates.push({ resolve, reject }); });
  const matchers = () => ({ toBe: () => undefined, toBeVisible: pending, toPass: pending, not: { toBeHidden: pending } });
  const expect = Object.assign((_actual: unknown) => matchers(), {
    poll: (_fn: () => unknown) => matchers(),
    soft: (_actual: unknown) => matchers(),
    configure: (_o: unknown) => expect,
    any: 'kept',
  });
  return { expect, gates };
}

test('an async matcher nobody settled is still pending at the end; a settled one is not', async () => {
  const { expect: base, gates } = fakeExpect();
  const expect = trackExpect(base);
  const tracker = beginUnawaited();
  try {
    void expect.poll(() => 1).toBeVisible(); // line 25: left pending
    const done = expect(1).toBeVisible() as Promise<unknown>;
    gates[1]!.resolve(); await done;
    void expect(1).not.toBeHidden();
    assert.equal(expect(1).toBe(1), undefined); // sync matchers are not tracked
  } finally { endUnawaited(tracker); }
  tracker.collect();
  assert.deepEqual(tracker.found.map((e) => e.matcher), ['expect.poll(…).toBeVisible', 'expect(…).not.toBeHidden']);
  assert.match(tracker.found[0]!.site?.file ?? '', /unawaited\.test\.ts$/);
  assert.equal(tracker.found[0]!.site?.line, 25);
});

test('collect() twice does not list an entry twice, and keeps ones found earlier that settle later', async () => {
  const { expect: base, gates } = fakeExpect();
  const expect = trackExpect(base);
  const tracker = beginUnawaited();
  const p = expect(1).toBeVisible() as Promise<unknown>;
  tracker.collect();
  gates[0]!.reject(new Error('session closed'));
  await p.catch(() => {});
  tracker.collect();
  endUnawaited(tracker);
  assert.equal(tracker.found.length, 1);
});

test('the promise the test gets settles like the matcher\'s; a rejection stays unhandled for nobody but the caller', async () => {
  const { expect: base, gates } = fakeExpect();
  const expect = trackExpect(base);
  const tracker = beginUnawaited();
  const ok = expect(1).toBeVisible() as Promise<unknown>;
  const bad = expect(2).toBeVisible() as Promise<unknown>;
  gates[0]!.resolve('value'); gates[1]!.reject(new Error('boom'));
  assert.equal(await ok, 'value');
  await assert.rejects(bad, /boom/);
  endUnawaited(tracker);
});

test('no tracker: nothing is recorded and the matcher\'s own promise comes back', () => {
  const { expect: base } = fakeExpect();
  const expect = trackExpect(base);
  const p = expect(1).toBeVisible();
  assert.ok(p instanceof Promise);
});

test('configure() returns a tracked expect; other properties pass through', () => {
  const { expect: base } = fakeExpect();
  const expect = trackExpect(base);
  assert.equal(expect.any, 'kept');
  const tracker = beginUnawaited();
  void expect.configure({}).soft(1).toBeVisible();
  endUnawaited(tracker);
  tracker.collect();
  assert.deepEqual(tracker.found.map((e) => e.matcher), ['expect.soft(…).toBeVisible']);
});

test('callSite reads V8 frames: Windows, POSIX, file URLs, async, and skips node: frames', () => {
  const stack = (...frames: string[]) => ['Error', ...frames.map((f) => `    at ${f}`)].join('\n');
  assert.deepEqual(callSite(stack('D:\\a\\b\\x.spec.ts:12:5')), { file: 'D:\\a\\b\\x.spec.ts', line: 12, column: 5 });
  assert.deepEqual(callSite(stack('Object.<anonymous> (/home/u/x.spec.ts:3:9)')), { file: '/home/u/x.spec.ts', line: 3, column: 9 });
  assert.deepEqual(callSite(stack('node:internal/process/task_queues:95:5', 'async helper (file:///home/u/h.mjs:7:1)')), { file: '/home/u/h.mjs', line: 7, column: 1 });
  assert.deepEqual(callSite(stack('async Promise.all (index 0)', 'async /srv/t.ts:1:2')), { file: '/srv/t.ts', line: 1, column: 2 });
  assert.equal(callSite(undefined), undefined);
});

test('the report and the error name each assertion and its line, relative to rootDir', () => {
  const found = [
    { matcher: 'expect.poll(…).toBe', site: { file: '/repo/tests/a.spec.ts', line: 4, column: 3 } },
    { matcher: 'expect(…).toPass', site: undefined },
  ];
  const md = renderUnawaitedReport(found, '/repo');
  assert.match(md, /^# Playnium: assertions nobody awaited/);
  assert.match(md, /\| `expect.poll\(…\).toBe` \| tests\/a.spec.ts:4 \|/);
  assert.match(md, /\| `expect\(…\).toPass` \| unknown \|/);
  assert.equal(unawaitedMessage(found, '/repo'),
    "[playnium] unawaited: 2 assertions were not awaited and had not finished when the test ended: expect.poll(…).toBe at tests/a.spec.ts:4; expect(…).toPass at an unknown line. Add `await` before each (playnium.unawaited: 'error').");
});
