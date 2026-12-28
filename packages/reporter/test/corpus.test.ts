import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRedactor } from '../src/redact.js';
import { clusterId, errorSignature } from '../src/signature.js';
import { FAKE_JWT } from './fakes.js';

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
// signatures do. One example per rule, clip and builtin redaction; append examples for new ones.
const target = (locator: string) => `Error: expect(locator).toBeVisible() failed\n\nLocator: ${locator}\n`;
const EXAMPLES = [
  'Error: first line only\nsecond line', 'TimeoutError: Timeout 300ms exceeded, box 12.5px', 'Error: at https://app.test/orders?id=1',
  'Error: order 11111111-1111-4111-8111-111111111111', 'Error: at 2026-01-02T03:04:05.678Z', 'Error: connect 127.0.0.1:4310', 'Error: item nth(7) and nth=7',
  'Error: element #item_48214', 'Error: pointer 0xBEEF', 'Error: commit deadbeef01', 'Error: 48214 rows', 'Error: in /home/ci/app/a.spec.ts', 'Error: in C:\\ci\\a.spec.ts',
  'Error: resolved to 2 elements', 'Error: attempt #3', 'Error: two  spaces', `Error: ${'long headline '.repeat(30)}`, `Error: ${'word '.repeat(1000)}`,
  target("getByTestId('11111111-1111-4111-8111-111111111111')"), target("getByText('2026-01-02 03:04')"), target("locator('li').nth(7)"), target("locator('#row-48214')"),
  target("locator('[data-commit=deadbeef01]')"), target("getByText('two  spaces')"), target(`locator('main')${".locator('div.wrapper')".repeat(20)}.getByText('Save')`),
  target(`getByText('${'word '.repeat(1000)}')`), "Error: locator.click: Timeout 300ms exceeded.\nCall log:\n  - waiting for getByRole('button') to be visible\n",
  `Error: ${FAKE_JWT}`, 'Error: Bearer abc123DEF456ghi789', 'Error: Basic dXNlcjpwYXNzMTIz', 'Error: AKIAIOSFODNN7EXAMPLE', 'Error: got ?access_token=abc', target("getByText('postgres://admin:hunter2@db/app')"), target("getByText('https://tok123@db/app')"), 'Error: jane@example.com',
];
test('a change that moves a signature comes with a new SIGNATURE_VERSION', () => {
  const redact = createRedactor();
  const signatures = EXAMPLES.map((message) => errorSignature(redact(message)));
  assert.equal(clusterId(signatures.join('\n')), 'v1-1ae4d95e0817',
    `signatures moved: bump SIGNATURE_VERSION in src/signature.ts, then pin the new value here and name the change in the CHANGELOG\n${signatures.join('\n')}`);
});
