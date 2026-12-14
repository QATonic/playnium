import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HistoryStore } from '../src/store.js';
import { lineStartsFromEnd, linesFromEnd } from '../src/tail.js';

// M4-S07: history is read from its end, and capped. Pruning keeps the newest lines byte for
// byte, cuts to 90% of the cap it crossed, and never below the runs the reporter analyzes.

const withDir = (fn: (dir: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-prune-'));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
};
const run = (id: string, pad = 0) =>
  JSON.stringify({ schema: 1, runId: id, startedAt: '2026-12-14T00:00:00.000Z', durationMs: 1, totals: { passed: 1, failed: 0, flaky: 0, skipped: 0 }, tests: [], ...(pad ? { pad: 'x'.repeat(pad) } : {}) });
const history = (n: number, pad = 0) => Array.from({ length: n }, (_, i) => run(`r${i + 1}`, pad)).join('\n') + '\n';
const ids = (file: string) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => (JSON.parse(l) as { runId: string }).runId);

// The reference: what read() did before it tailed the file.
const naive = (text: string) => text.split('\n').filter(Boolean).reverse();

test('linesFromEnd yields the same lines as splitting the whole file, at any chunk size', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    const samples = [
      '',
      '\n\n',
      'one',
      'one\n',
      'one\ntwo\nthree\n',
      'one\n\n\ntwo', // empty lines, and a last line with no newline (a torn append)
      'ünïcödé €uro\n日本語のテスト\n🙂🙃 emoji\nplain\n', // multi-byte characters across chunk edges
      `${'a'.repeat(300)}\nb\n${'c'.repeat(1000)}\n`,
    ];
    for (const text of samples) {
      writeFileSync(file, text);
      for (const [first, max] of [[1, 1], [3, 16], [7, 7], [64, 1 << 20]] as const) {
        const got = [...linesFromEnd(file, first, max)].map((b) => b.toString('utf8'));
        assert.deepEqual(got, naive(text), `${JSON.stringify(text.slice(0, 30))} at chunk ${first}..${max}`);
      }
    }
  });
});

test('linesFromEnd stops reading when the caller stops: the file is closed', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    writeFileSync(file, history(50));
    for (const line of linesFromEnd(file, 8, 8)) { assert.match(line.toString(), /r50/); break; }
    rmSync(file); // fails on Windows while a descriptor is still open
  });
});

test('lineStartsFromEnd gives each non-empty line\'s offset, newest first', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    const text = 'aa\n\nbbb\nc';
    writeFileSync(file, text);
    for (const chunk of [1, 2, 4, 1 << 20]) assert.deepEqual([...lineStartsFromEnd(file, chunk)], [8, 4, 0], `chunk ${chunk}`);
  });
});

test('read(limit) from the end matches the whole-file reader on runs, skips and order', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    writeFileSync(file, [run('a'), '{"runId": "half', run('b'), JSON.stringify({ schema: 9, runId: 'future' }), 'null', run('c')].join('\n'));
    const store = new HistoryStore(file);
    assert.deepEqual(store.read(2).map((r) => r.runId), ['b', 'c']);
    assert.equal(store.skippedNewer, 1);
    assert.deepEqual(store.read(0).map((r) => r.runId), ['a', 'b', 'c']);
    writeFileSync(file, '');
    assert.deepEqual(store.read(5), []);
  });
});

test('prune keeps exactly the newest 90% of maxRuns, in order, byte for byte', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    const text = history(21);
    writeFileSync(file, text);
    const r = new HistoryStore(file).prune({ maxRuns: 20, maxBytes: 0, minRuns: 5 });
    assert.deepEqual(r && { before: r.runsBefore, after: r.runsAfter, overFloor: r.overFloor }, { before: 21, after: 18, overFloor: false });
    assert.equal(readFileSync(file, 'utf8'), text.split('\n').slice(3).join('\n'));
    assert.deepEqual(ids(file), Array.from({ length: 18 }, (_, i) => `r${i + 4}`));
    assert.equal(r!.bytesAfter, Buffer.byteLength(readFileSync(file)));
    assert.deepEqual(readdirSync(dir), ['h.jsonl'], 'no temp file left');
  });
});

test('prune does nothing at or under both caps, and a cap of 0 is no cap', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    const text = history(20, 100);
    writeFileSync(file, text);
    const store = new HistoryStore(file);
    assert.equal(store.prune({ maxRuns: 20, maxBytes: Buffer.byteLength(text), minRuns: 1 }), null);
    assert.equal(store.prune({ maxRuns: 0, maxBytes: 0, minRuns: 1 }), null);
    assert.equal(store.prune({ maxRuns: 0, maxBytes: Buffer.byteLength(text), minRuns: 1 }), null);
    assert.equal(readFileSync(file, 'utf8'), text);
    assert.equal(new HistoryStore(join(dir, 'missing.jsonl')).prune({ maxRuns: 1, maxBytes: 1, minRuns: 1 }), null);
  });
});

test('over maxBytes with fewer than maxRuns runs: keep the newest that fit 90% of maxBytes', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    writeFileSync(file, history(10, 1000));
    const lineBytes = Buffer.byteLength(run('r10', 1000)) + 1;
    // 10 lines over a cap of 6 lines' worth; 90% of it holds 5 lines.
    const r = new HistoryStore(file).prune({ maxRuns: 200, maxBytes: lineBytes * 6, minRuns: 1 });
    assert.equal(r?.runsAfter, 5);
    assert.deepEqual(ids(file), ['r6', 'r7', 'r8', 'r9', 'r10']);
  });
});

test('the analysis window is a floor: kept above maxBytes, and said so', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    writeFileSync(file, history(30, 1000));
    const lineBytes = Buffer.byteLength(run('r30', 1000)) + 1;
    const r = new HistoryStore(file).prune({ maxRuns: 200, maxBytes: lineBytes * 6, minRuns: 20 });
    assert.equal(r?.runsAfter, 20);
    assert.equal(r?.overFloor, true);
    assert.deepEqual(ids(file), Array.from({ length: 20 }, (_, i) => `r${i + 11}`));
  });
});

test('one run bigger than maxBytes is kept: history never prunes to nothing', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    writeFileSync(file, history(3, 5000));
    const r = new HistoryStore(file).prune({ maxRuns: 200, maxBytes: 100, minRuns: 0 });
    assert.equal(r?.runsAfter, 1);
    assert.deepEqual(ids(file), ['r3']);
  });
});

test('newer-schema and torn lines are kept verbatim; empty lines before the cut go', () => {
  withDir((dir) => {
    const file = join(dir, 'h.jsonl');
    const kept = [JSON.stringify({ schema: 9, runId: 'future', extra: [1, 2] }), '{"runId": "torn', run('last')];
    writeFileSync(file, [run('old1'), '', run('old2'), ...kept].join('\n') + '\n');
    const r = new HistoryStore(file).prune({ maxRuns: 4, maxBytes: 0, minRuns: 1 });
    assert.equal(r?.runsBefore, 5);
    assert.equal(readFileSync(file, 'utf8'), kept.join('\n') + '\n');
  });
});
