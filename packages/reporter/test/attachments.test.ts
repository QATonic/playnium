import { PASSED } from './fakes.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { attachmentHref, attachmentRef, collectInline, INLINE_MAX_BYTES, inlinable, isTrace, shellSafePath } from '../src/attachments.js';
import { renderHtml } from '../src/html.js';
import type { AttachmentRef, RunRecord, TestRecord } from '../src/types.js';

// M4-S04: the report links a failed test's attachments and shows Playnium's markdown inline.
const root = resolve('/proj');
const report = join(root, 'playnium-report');

test('attachmentRef: a file is stored relative to the report folder, with / separators', () => {
  const ref = attachmentRef({ name: 'trace', contentType: 'application/zip', path: join(root, 'test-results', 'a-chromium', 'trace.zip') }, 0, report);
  assert.deepEqual(ref, { attempt: 0, name: 'trace', contentType: 'application/zip', path: '../test-results/a-chromium/trace.zip' });
});

test('attachmentRef: an in-memory attachment has no path', () => {
  assert.deepEqual(attachmentRef({ name: 'note', contentType: 'text/plain' }, 1, report), { attempt: 1, name: 'note', contentType: 'text/plain' });
});

test('attachmentHref: segments are percent-encoded; no href for an absolute path', () => {
  assert.equal(attachmentHref('../test-results/a b#1/trace.zip'), '../test-results/a%20b%231/trace.zip');
  assert.equal(attachmentHref('C:/elsewhere/trace.zip'), null);
  assert.equal(attachmentHref('/elsewhere/trace.zip'), null);
  assert.equal(attachmentHref('javascript:alert(1)'), null);
});

test('inlinable: only text/markdown named playnium-*; isTrace: the zip named trace', () => {
  assert.equal(inlinable({ attempt: 0, name: 'playnium-strict-mode.md', contentType: 'text/markdown' }), true);
  assert.equal(inlinable({ attempt: 0, name: 'error-context', contentType: 'text/markdown' }), false);
  assert.equal(inlinable({ attempt: 0, name: 'playnium-x.png', contentType: 'image/png' }), false);
  assert.equal(isTrace({ attempt: 0, name: 'trace', contentType: 'application/zip', path: '../t/trace.zip' }), true);
  assert.equal(isTrace({ attempt: 0, name: 'screenshot', contentType: 'image/png', path: '../t/s.png' }), false);
});

const md = (name: string): AttachmentRef => ({ attempt: 0, name, contentType: 'text/markdown', path: `../r/${name}` });
const failed = (attachments: AttachmentRef[]): TestRecord => ({ id: 'p::a.spec.ts::t', title: 't', file: 'a.spec.ts', project: 'p', outcome: 'unexpected', attempts: ['failed'], durationMs: 1, errorSignature: 's', errorHead: 'Error: x', attachments });

test('shellSafePath: Playwright output paths pass; quotes, $, spaces and backticks do not', () => {
  assert.equal(shellSafePath('test-results/a-chromium-retry1/trace.zip'), true);
  assert.equal(shellSafePath('../test-results/a/trace.zip'), true);
  for (const p of ['test-results/x"$(touch pwned)"/trace.zip', 'a b/trace.zip', 'a`id`/trace.zip', "a'b/trace.zip", 'a;b/trace.zip']) assert.equal(shellSafePath(p), false, p);
});

test('collectInline: reads only inlinable refs of failed tests, skips what is too big, stops at the total', () => {
  const a = md('playnium-a.md'), big = md('playnium-big.md'), b = md('playnium-b.md'), other = md('notes.md');
  const sizes: Record<string, number> = { 'playnium-a.md': 300, 'playnium-big.md': INLINE_MAX_BYTES + 1, 'playnium-b.md': 300 };
  const reads: string[] = [];
  const read = (ref: AttachmentRef) => { reads.push(ref.name); const n = sizes[ref.name]!; return n > INLINE_MAX_BYTES ? null : 'x'.repeat(n); };
  const passing: TestRecord = { ...failed([md('playnium-passing.md')]), outcome: 'expected' };
  const infra: TestRecord = { ...failed([md('playnium-infra.md')]), category: 'infra' };
  const c = md('playnium-c.md');
  sizes['playnium-c.md'] = 10;
  const inline = collectInline([failed([a, big, other, b, c]), passing, infra], read, 500);
  // a (300) fits; big is over 64 KB; b (300) would take the total to 600 > 500, so reading
  // stops there: c is never read, though it would fit. Passing and infra tests are not read.
  assert.deepEqual(reads, ['playnium-a.md', 'playnium-big.md', 'playnium-b.md']);
  assert.deepEqual([...inline.keys()].map((r) => r.name), ['playnium-a.md']);
});

test('collectInline: the total counts escaped HTML, so markup-heavy text cannot blow the budget', () => {
  const q = md('playnium-quotes.md');
  // 100 quotes are 600 bytes once escaped (&quot;): over a 500 total, though 100 raw.
  assert.equal(collectInline([failed([q])], () => '"'.repeat(100), 500).size, 0);
  assert.equal(collectInline([failed([q])], () => 'y'.repeat(100), 500).size, 1);
});

const run = (tests: TestRecord[]): RunRecord => ({ runId: 'r', startedAt: '2026-12-13T00:00:00Z', durationMs: 1, totals: { passed: 0, failed: tests.length, flaky: 0, skipped: 0 }, tests });
const html = (tests: TestRecord[], inline = new Map<AttachmentRef, string>()) =>
  renderHtml({ decision: PASSED, latest: run(tests), runs: [run(tests)], scores: [], clusters: [], passRates: [], inline, reportDir: 'playnium-report' });

test('renderHtml: a trace gets a relative link and the show-trace command from the config folder', () => {
  const out = html([failed([{ attempt: 0, name: 'trace', contentType: 'application/zip', path: '../test-results/a-chromium/trace.zip' }])]);
  assert.match(out, /<a href="\.\.\/test-results\/a-chromium\/trace\.zip">trace<\/a>/);
  assert.match(out, /<code>npx playwright show-trace test-results\/a-chromium\/trace\.zip<\/code>/);
});

test('renderHtml: a trace path a shell would interpret gets a link but no command', () => {
  const out = html([failed([{ attempt: 0, name: 'trace', contentType: 'application/zip', path: '../test-results/x"$(touch pwned)"/trace.zip' }])]);
  assert.match(out, /<a href="\.\.\/test-results\/x%22%24\(touch%20pwned\)%22\/trace\.zip">trace<\/a>/);
  assert.ok(!out.includes('show-trace'));
});

test('renderHtml: inline markdown is escaped; one too big to inline is a link; an in-memory one says so', () => {
  const small = md('playnium-strict-mode.md'), big = md('playnium-big.md');
  const memory: AttachmentRef = { attempt: 0, name: 'playnium-memo.md', contentType: 'text/markdown' };
  const out = html([failed([small, big, memory])], new Map([[small, '## Verdict\n<script>alert(1)</script>']]));
  assert.match(out, /<details open><summary>playnium-strict-mode\.md<\/summary><pre>## Verdict\n&lt;script&gt;alert\(1\)&lt;\/script&gt;<\/pre><\/details>/);
  assert.ok(!out.includes('<script>alert(1)'));
  assert.match(out, /<a href="\.\.\/r\/playnium-big\.md">playnium-big\.md<\/a>/);
  assert.match(out, /playnium-memo\.md <span class="muted">\(not linked: kept in memory, or on another drive\)<\/span>/);
});

test('renderHtml: attachments of a retried test are labelled by attempt', () => {
  const t = { ...failed([{ ...md('a.md'), attempt: 0 }, { ...md('b.md'), attempt: 1 }]), attempts: ['failed', 'failed'] as TestRecord['attempts'] };
  const out = html([t]);
  assert.match(out, /attempt 1: <a href="\.\.\/r\/a\.md">a\.md<\/a>/);
  assert.match(out, /attempt 2: <a href="\.\.\/r\/b\.md">b\.md<\/a>/);
});

test('renderHtml at 5,000 tests with attachments on 500 failures stays under 2 MB', () => {
  const tests: TestRecord[] = [];
  const inline = new Map<AttachmentRef, string>();
  for (let i = 0; i < 5000; i++) {
    if (i % 10) { tests.push({ ...failed([]), id: `p::a::t${i}`, title: `t${i}`, outcome: 'expected', attachments: undefined, errorSignature: null, errorHead: null }); continue; }
    const refs: AttachmentRef[] = [
      { attempt: 0, name: 'trace', contentType: 'application/zip', path: `../test-results/a-t${i}-chromium/trace.zip` },
      { attempt: 0, name: 'screenshot', contentType: 'image/png', path: `../test-results/a-t${i}-chromium/test-failed-1.png` },
      md(`playnium-strict-mode-${i}.md`),
    ];
    // collectInline's default total is what the reporter uses.
    tests.push({ ...failed(refs), id: `p::a::t${i}`, title: `t${i}` });
  }
  // Escapes heavily (&quot; is 6 bytes): the budget counts the escaped size (review F-1).
  const read = () => '"<'.repeat(4 * 1024);
  const out = html(tests, collectInline(tests, read));
  assert.ok(Buffer.byteLength(out) <= 2 * 1024 * 1024, `${Buffer.byteLength(out)} bytes`);
});
