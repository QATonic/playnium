import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import PlayniumReporter from '../src/index.js';
import type { PlayniumReporterOptions } from '../src/index.js';
import { FAKE_JWT } from './fakes.js';

// M4-S16: a CI consumer reads clusters from summary.json. Two clusters with one headline must
// be told apart there, and the same cluster recognised in the next run.
type Cluster = { clusterId: string; head: string; locator: string | null; count: number };
const HEAD = 'Error: expect(locator).toBeVisible() failed';
const visible = (locator: string) => `${HEAD}\n\nLocator: ${locator}\nExpected: visible\nTimeout: 300ms\n`;
const RECEIPT = visible("getByTestId('receipt')");
const INVOICE = visible("getByTestId('invoice')");

let dir: string;
const saved = process.env.GITHUB_STEP_SUMMARY;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'playnium-cluster-')); delete process.env.GITHUB_STEP_SUMMARY; });
afterEach(() => { rmSync(dir, { recursive: true, force: true }); if (saved !== undefined) process.env.GITHUB_STEP_SUMMARY = saved; });

/** One failing test per message; returns summary.json's clusters and its raw text. */
async function run(messages: string[], options: PlayniumReporterOptions = {}) {
  const reporter = new PlayniumReporter({ stdout: false, ...options });
  reporter.onBegin({ configFile: join(dir, 'playwright.config.ts'), rootDir: dir } as never, { allTests: () => [] } as never);
  messages.forEach((message, i) => {
    const title = `t${i}`;
    const t = {
      title, location: { file: join(dir, 'a.spec.ts'), line: 1, column: 1 }, repeatEachIndex: 0,
      parent: { project: () => ({ name: 'p', repeatEach: 1 }) }, titlePath: () => ['', 'p', 'a.spec.ts', title], outcome: () => 'unexpected',
    };
    reporter.onTestEnd(t as never, { status: 'failed', startTime: new Date(), duration: 1, attachments: [], errors: [{ message }], error: { message }, steps: [] } as never);
  });
  await reporter.onEnd({ status: 'failed', startTime: new Date(), duration: 1 } as never);
  const text = readFileSync(join(dir, 'playnium-report', 'summary.json'), 'utf8');
  return { text, clusters: (JSON.parse(text) as { clusters: Cluster[] }).clusters };
}
const one = async (message: string, options?: PlayniumReporterOptions) => {
  const { clusters } = await run([message], options);
  assert.equal(clusters.length, 1);
  return clusters[0]!;
};

test('one headline on two locators: two ids, each with its locator and count', async () => {
  const { clusters } = await run([RECEIPT, INVOICE, RECEIPT]);
  assert.deepEqual(clusters.map(({ clusterId, ...rest }) => rest), [
    { head: HEAD, locator: "getByTestId('receipt')", count: 2 },
    { head: HEAD, locator: "getByTestId('invoice')", count: 1 },
  ]);
  for (const c of clusters) assert.match(c.clusterId, /^v1-[0-9a-f]{12}$/);
  assert.notEqual(clusters[0]!.clusterId, clusters[1]!.clusterId);
});

test('ids do not depend on test order', async () => {
  const ids = async (...m: string[]) => Object.fromEntries((await run(m)).clusters.map((c) => [c.locator, c.clusterId]));
  const first = await ids(RECEIPT, INVOICE);
  assert.equal(Object.keys(first).length, 2);
  assert.deepEqual(await ids(INVOICE, RECEIPT, INVOICE), first);
});

test('ids are equal across runs that differ in a normalized value only, in the headline or the locator', async () => {
  const message = (uuid: string, ms: number) => `Error: order ${uuid} not saved after ${ms}ms\n\nLocator: getByTestId('row-${uuid}')\n`;
  const a = await one(message('11111111-1111-4111-8111-111111111111', 300));
  const b = await one(message('22222222-2222-4222-8222-222222222222', 941));
  assert.match(a.clusterId, /^v1-/);
  assert.equal(a.clusterId, b.clusterId);
  assert.equal(a.locator, "getByTestId('row-<uuid>')", 'shown as it is clustered');
});

test('an error with no locator: null, not a missing key; another headline is another id', async () => {
  const { clusters } = await run(['Error: boom', 'Error: bang']);
  assert.deepEqual(clusters.map((c) => c.locator), [null, null]);
  assert.equal(new Set(clusters.map((c) => c.clusterId)).size, 2);
});

test('a secret in a locator is in neither field, and does not change the id', async () => {
  const redact = { patterns: [/ORD-\d+/] };
  for (const [a, b, shown] of [
    [FAKE_JWT, 'jane@example.com', null],
    [FAKE_JWT, FAKE_JWT.replace('eyJzdWIi', 'eyJhYmNk'), 'jwt'],
    ['ORD-123456', 'ORD-987654', 'custom'],
  ] as const) {
    const first = await run([visible(`getByText('${a}')`)], { redact });
    const second = await run([visible(`getByText('${b}')`)], { redact });
    for (const [text, secret] of [[first.text, a], [second.text, b]] as const) assert.ok(!text.includes(secret), secret);
    if (shown === null) continue; // two kinds of secret are two placeholders
    assert.equal(first.clusters[0]!.locator, `getByText('[redacted:${shown}]')`);
    assert.equal(first.clusters[0]!.clusterId, second.clusters[0]!.clusterId, 'the id is made after redaction: it says nothing about the value');
  }
});

test('a secret across the cut of an oversized locator is dropped, not shown in half', async () => {
  for (const [secret, start] of [[FAKE_JWT, FAKE_JWT.slice(0, 12)], ['jane.roe@example.com', 'jane'], ['jan\u00e9.roe@example.com', 'jan\u00e9'], ['postgres://admin:hun!ter2@db', 'hun!'], ['jane.roe@ex\u001b[31mample.com', 'jane']] as const) {
    // The Locator: line is read up to 4,000 characters; end the secret just beyond that.
    for (const over of [1, 10, secret.length - 6]) {
      const before = "getByText('";
      const pad = 'x '.repeat(4000).slice(0, 4000 - 'Locator: '.length - before.length - secret.length + over - 1) + ' ';
      const { text, clusters } = await run([visible(`${before}${pad}${secret} ${'y '.repeat(100)}')`)]);
      assert.ok(!text.includes(start), `${over} over: ${clusters[0]!.locator}`);
      assert.match(clusters[0]!.locator!, /\[truncated\]$/);
    }
  }
});

test('two clusters that differ only in half an emoji still have two ids', async () => {
  // The locator clip keeps the last 99 characters, so it starts inside the emoji (the halves
  // differ in the second unit); the headline clip ends inside it (they differ in the first).
  const cut = (emoji: string) => visible(`getByText('${'a b '.repeat(60)}${emoji}${'c d '.repeat(24)}')`);
  for (const messages of [[cut('\u{1F600}'), cut('\u{1F601}')], ['\u{1F600}', '\u{1F916}'].map((e) => `Error: ${'a b '.repeat(60).slice(0, 239)}${e}`)]) {
    const { clusters } = await run(messages);
    assert.equal(clusters.length, 2);
    assert.notEqual(clusters[0]!.clusterId, clusters[1]!.clusterId);
  }
});

test('a very long locator is clipped to both ends; the id is that of its cluster', async () => {
  const long = (leaf: string) => `locator('main')${".locator('div.wrapper')".repeat(100)}.getByText('${leaf}')`;
  const { clusters } = await run([visible(long('Save')), visible(long('Cancel')), visible(long('Save'))]);
  assert.deepEqual(clusters.map((c) => c.count), [2, 1]);
  assert.notEqual(clusters[0]!.clusterId, clusters[1]!.clusterId);
  for (const [c, leaf] of [[clusters[0]!, 'Save'], [clusters[1]!, 'Cancel']] as const) {
    assert.ok(c.locator!.length <= 160, String(c.locator!.length));
    assert.ok(c.locator!.startsWith("locator('main')") && c.locator!.endsWith(`.getByText('${leaf}')`), c.locator!);
  }
  assert.equal((await one(visible(long('Save')))).clusterId, clusters[0]!.clusterId);
});
