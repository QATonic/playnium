import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HistoryStore, HISTORY_SCHEMA } from '../src/store.js';
import type { RunRecord } from '../src/types.js';

// M4-S09: every line carries the schema it was written with. A missing field is schema 0
// (the shape before versioning, which is the same shape as 1); a newer schema is skipped and
// counted, never half-read.

const line = (runId: string, schema?: number) =>
  JSON.stringify({ ...(schema === undefined ? {} : { schema }), runId, startedAt: '2026-12-12T00:00:00.000Z', durationMs: 1, totals: { passed: 1, failed: 0, flaky: 0, skipped: 0 }, tests: [] });

const withFile = (content: string, fn: (store: HistoryStore, file: string) => void) => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-store-'));
  try {
    const file = join(dir, 'history.jsonl');
    writeFileSync(file, content);
    fn(new HistoryStore(file), file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

test('a v0 line (no schema field) and a v1 line are both read', () => {
  withFile([line('old'), line('new', 1)].join('\n') + '\n', (store) => {
    assert.deepEqual(store.read().map((r) => r.runId), ['old', 'new']);
    assert.equal(store.skippedNewer, 0);
  });
});

test('a line from a newer schema is skipped and counted', () => {
  withFile([line('a', 1), line('future', 2), line('b', 1), line('future2', 7)].join('\n') + '\n', (store) => {
    assert.deepEqual(store.read().map((r) => r.runId), ['a', 'b']);
    assert.equal(store.skippedNewer, 2);
  });
});

test('skipped lines do not use up the limit: the last N readable runs come back', () => {
  withFile([line('a', 1), line('b', 1), line('c', 1), line('f1', 2), line('f2', 2)].join('\n') + '\n', (store) => {
    assert.deepEqual(store.read(2).map((r) => r.runId), ['b', 'c']);
    assert.equal(store.skippedNewer, 2);
  });
});

test('a corrupt line is still skipped, and is not counted as newer', () => {
  withFile([line('a', 1), '{"runId": "half', line('b', 1)].join('\n') + '\n', (store) => {
    assert.deepEqual(store.read().map((r) => r.runId), ['a', 'b']);
    assert.equal(store.skippedNewer, 0);
  });
});

test('append writes the current schema', () => {
  withFile('', (store, file) => {
    store.append(JSON.parse(line('x')) as RunRecord);
    assert.equal((JSON.parse(readFileSync(file, 'utf8').trim()) as { schema: unknown }).schema, HISTORY_SCHEMA);
    assert.equal(HISTORY_SCHEMA, 1);
  });
});

test('a missing file reads as no runs', () => {
  const store = new HistoryStore(join(tmpdir(), `playnium-missing-${process.pid}`, 'history.jsonl'));
  assert.deepEqual(store.read(), []);
  assert.equal(store.skippedNewer, 0);
});

test('skippedNewer counts the latest read only', () => {
  withFile([line('a', 1), line('f', 2)].join('\n') + '\n', (store, file) => {
    store.read();
    assert.equal(store.skippedNewer, 1);
    writeFileSync(file, line('a', 1) + '\n');
    store.read();
    assert.equal(store.skippedNewer, 0);
  });
});

test('a line that is valid JSON but not a run is skipped, not a crash', () => {
  withFile([line('a', 1), 'null', '42', line('b', 1)].join('\n') + '\n', (store) => {
    assert.deepEqual(store.read().map((r) => r.runId), ['a', 'b']);
  });
});

test('a limit of 0 reads every run, as before versioning', () => {
  withFile([line('a'), line('b', 1), line('c', 1)].join('\n') + '\n', (store) => {
    assert.deepEqual(store.read(0).map((r) => r.runId), ['a', 'b', 'c']);
  });
});

// M4-S01: a merge step re-run with the same PLAYNIUM_RUN_ID must not count the run twice.
test('append skips a run whose runId is already in the file, and says so', () => {
  withFile(line('older') + '\n' + line('ci-run-42-1') + '\n', (store, file) => {
    assert.equal(store.append(JSON.parse(line('ci-run-42-1')) as RunRecord, { once: true }), false);
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);
    assert.equal(store.append(JSON.parse(line('ci-run-43-1')) as RunRecord, { once: true }), true);
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 3);
  });
});

test('dedupe matches the runId field only, not the same text elsewhere in a line', () => {
  const other = JSON.stringify({ runId: 'a', startedAt: 'x', durationMs: 1, totals: {}, tests: [{ title: 'ci-run-42-1' }] });
  withFile(other + '\n', (store) => {
    assert.equal(store.append(JSON.parse(line('ci-run-42-1')) as RunRecord, { once: true }), true);
  });
});

test('dedupe finds the runId wherever the key sits; without once nothing is read or skipped', () => {
  const reordered = JSON.stringify({ startedAt: 'x', runId: 'ci-run-42-1', durationMs: 1, totals: {}, tests: [] });
  withFile(reordered + '\n', (store, file) => {
    assert.equal(store.append(JSON.parse(line('ci-run-42-1')) as RunRecord, { once: true }), false);
    assert.equal(store.append(JSON.parse(line('ci-run-42-1')) as RunRecord), true);
    assert.equal(readFileSync(file, 'utf8').trim().split('\n').length, 2);
  });
});
