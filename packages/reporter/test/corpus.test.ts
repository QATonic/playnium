import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clusterId, errorSignature } from '../src/signature.js';

// M4-S03: a corpus of real Playwright error shapes (test/fixtures/errors.txt). Entries of
// one kind are the same failure; different kinds are different failures. The resulting
// signatures are frozen in errors.snapshot.txt, reviewed by a human once: a rule change that
// moves any of them fails here and has to be reviewed again (UPDATE_SNAPSHOT=1 rewrites it).

const here = dirname(fileURLToPath(import.meta.url));
const corpusFile = join(here, 'fixtures', 'errors.txt');
const snapshotFile = join(here, 'fixtures', 'errors.snapshot.txt');

function corpus(): Array<{ kind: string; message: string }> {
  const out: Array<{ kind: string; message: string }> = [];
  for (const block of readFileSync(corpusFile, 'utf8').replace(/\r\n/g, '\n').split(/^== /m).slice(1)) {
    const nl = block.indexOf('\n');
    out.push({ kind: block.slice(0, nl).trim(), message: block.slice(nl + 1).trimEnd() });
  }
  return out;
}

test('the corpus has at least 30 errors', () => {
  assert.ok(corpus().length >= 30, `${corpus().length} entries`);
});

test('each kind is one signature, different kinds never share one, at most 8 in all', () => {
  const byKind = new Map<string, Set<string>>();
  for (const { kind, message } of corpus()) {
    const set = byKind.get(kind) ?? new Set<string>();
    set.add(errorSignature(message));
    byKind.set(kind, set);
  }
  for (const [kind, sigs] of byKind) assert.equal(sigs.size, 1, `${kind} split into:\n${[...sigs].join('\n')}`);
  const sigs = [...byKind.values()].map((s) => [...s][0]!);
  assert.equal(new Set(sigs).size, byKind.size, `two kinds share a signature:\n${sigs.join('\n')}`);
  assert.ok(sigs.length <= 8, `${sigs.length} signatures`);
});

test('the signatures match the reviewed snapshot', () => {
  const seen = new Map<string, string>();
  for (const { kind, message } of corpus()) seen.set(kind, errorSignature(message));
  const actual = [...seen].map(([kind, sig]) => `${kind}\t${sig}`).join('\n') + '\n';
  if (process.env.UPDATE_SNAPSHOT === '1' || !existsSync(snapshotFile)) {
    writeFileSync(snapshotFile, actual);
    if (process.env.UPDATE_SNAPSHOT !== '1') assert.fail('no snapshot yet: wrote errors.snapshot.txt, review it and run again');
    return;
  }
  assert.equal(actual, readFileSync(snapshotFile, 'utf8').replace(/\r\n/g, '\n'));
});

// M4-S16: `clusterId` in summary.json is compared between runs, so its version must change when
// signatures do. Only the first 32 errors count here: adding one to the corpus is no change.
test('a rule change that moves a signature comes with a new SIGNATURE_VERSION', () => {
  const signatures = corpus().slice(0, 32).map(({ message }) => errorSignature(message));
  assert.equal(signatures.length, 32);
  assert.equal(clusterId(signatures.join('\n')), 'v1-7d4a6c8fa1b1',
    'signatures moved: bump SIGNATURE_VERSION in src/signature.ts, then pin the new value here and name the change in the CHANGELOG');
});
