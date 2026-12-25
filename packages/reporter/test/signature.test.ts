import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorSignature, signatureTarget } from '../src/signature.js';
import { assertLinear } from './growth.js';

test('strips element counts so strict-mode errors cluster', () => {
  const a = errorSignature("Error: strict mode violation: getByRole('button') resolved to 2 elements:\n 1) <button>…");
  const b = errorSignature("Error: strict mode violation: getByRole('button') resolved to 3 elements:\n 1) <button>…");
  assert.equal(a, b);
});

test('strips durations and pixels', () => {
  const a = errorSignature('Timeout 30000ms exceeded while waiting for locator at 120px');
  const b = errorSignature('Timeout 15000ms exceeded while waiting for locator at 48px');
  assert.equal(a, b);
});

test('strips paths and hex ids', () => {
  const a = errorSignature('ENOENT /home/a/project/tests/x.spec.ts id 0xdeadbeef');
  const b = errorSignature('ENOENT /ci/runner/tests/x.spec.ts id 0x1234abcd');
  assert.equal(a, b);
});

test('keeps distinct errors distinct', () => {
  const a = errorSignature('expect(locator).toBeVisible() failed');
  const b = errorSignature('expect(locator).toHaveText() failed');
  assert.notEqual(a, b);
});

// M4-S03. Every rule below has a pair: variants that must cluster, and a near miss that must
// not. Message shapes are Playwright 1.63's, captured from a run of deliberate failures.

const visible = (locator: string, timeout = '300ms') =>
  `Error: expect(locator).toBeVisible() failed\n\nLocator: ${locator}\nExpected: visible\nTimeout: ${timeout}\nError: element(s) not found\n\nCall log:\n  - Expect "toBeVisible" with timeout ${timeout}\n  - waiting for ${locator}\n`;
const clickTimeout = (locator: string, timeout = '300ms') =>
  `TimeoutError: locator.click: Timeout ${timeout} exceeded.\nCall log:\n  - waiting for ${locator}\n\n\n  29 |   await page.getByRole('button').click();\n`;

test('locator-aware: toBeVisible on different locators stays distinct', () => {
  assert.notEqual(errorSignature(visible("getByText('Save')")), errorSignature(visible("getByText('Cancel')")));
});

test('locator-aware: the same locator with different timeouts clusters', () => {
  assert.equal(errorSignature(visible("getByRole('button', { name: 'Checkout' })", '300ms')), errorSignature(visible("getByRole('button', { name: 'Checkout' })", '700ms')));
});

test('locator-aware: the signature names the locator', () => {
  assert.match(errorSignature(visible("getByText('Save')")), /getByText\('Save'\)/);
});

test('Locator: lines are padded inconsistently by Playwright; the padding does not matter', () => {
  assert.equal(errorSignature(visible("locator('#title')")), errorSignature(visible("locator('#title')").replace('Locator: ', 'Locator:  ')));
});

test('a "Locator:" in a source snippet is not the target', () => {
  const msg = "Error: expect(received).toBe(expected) // Object.is equality\n\nExpected: 3\nReceived: 2\n\n  12 |   // Locator: getByText('x')\n> 13 |   expect(1 + 1).toBe(3);\n";
  assert.equal(errorSignature(msg), errorSignature('Error: expect(received).toBe(expected) // Object.is equality'));
});

test('Call log: an action timeout takes its target from the first "waiting for" entry', () => {
  assert.notEqual(errorSignature(clickTimeout("getByRole('button', { name: 'Pay now' })")), errorSignature(clickTimeout("getByRole('button', { name: 'Refund' })")));
  assert.equal(errorSignature(clickTimeout("getByRole('button', { name: 'Refund' })", '300ms')), errorSignature(clickTimeout("getByRole('button', { name: 'Refund' })", '30000ms')));
});

test('Call log: "to be visible" after the locator is not part of the target', () => {
  const a = "Error: page.waitForSelector: Test timeout of 1000ms exceeded.\nCall log:\n  - waiting for locator('#never') to be visible\n";
  const b = "Error: page.waitForSelector: Test timeout of 5000ms exceeded.\nCall log:\n  - waiting for locator('#never')\n";
  assert.equal(errorSignature(a), errorSignature(b));
  assert.notEqual(errorSignature(a), errorSignature(a.replace('#never', '#later')));
});

test('Call log: entries that are not a locator (navigation, requests) are not a target', () => {
  const a = 'Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:2/login\nCall log:\n  - navigating to "http://127.0.0.1:2/login", waiting until "load"\n';
  assert.equal(errorSignature(a), errorSignature('Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:2/login'));
});

test('expect values: the matcher is kept, the expected and received values are dropped', () => {
  const text = (expected: string, received: string) =>
    `Error: expect(locator).toHaveText(expected) failed\n\nLocator:  getByTestId('total')\nExpected: "${expected}"\nReceived: "${received}"\nTimeout:  300ms\n`;
  assert.equal(errorSignature(text('Total: 41', 'Total: 42')), errorSignature(text('Total: 17', 'Total: 9')));
  assert.notEqual(errorSignature(text('a', 'b')), errorSignature(text('a', 'b').replace('toHaveText', 'toContainText')));
});

test('uuid: ids in the message cluster; a different message around them does not', () => {
  assert.equal(errorSignature('Error: Order 3f2b8c1e-9d4a-4b7e-8f21-6a5c0d9e7b13 not found'), errorSignature('Error: Order 0e1d2c3b-4a59-4687-9a1b-2c3d4e5f6a7b not found'));
  assert.notEqual(errorSignature('Error: Order 3f2b8c1e-9d4a-4b7e-8f21-6a5c0d9e7b13 not found'), errorSignature('Error: Invoice 3f2b8c1e-9d4a-4b7e-8f21-6a5c0d9e7b13 not found'));
});

test('uuid: ids inside a locator cluster', () => {
  assert.equal(errorSignature(visible(`locator('[data-order="3f2b8c1e-9d4a-4b7e-8f21-6a5c0d9e7b13"]')`)), errorSignature(visible(`locator('[data-order="a81bc81b-dead-4e5d-abff-90865d1e13b1"]')`)));
  assert.notEqual(errorSignature(visible(`locator('[data-order="3f2b8c1e-9d4a-4b7e-8f21-6a5c0d9e7b13"]')`)), errorSignature(visible(`locator('[data-invoice="3f2b8c1e-9d4a-4b7e-8f21-6a5c0d9e7b13"]')`)));
});

test('iso timestamp: times cluster, with or without milliseconds or offset', () => {
  assert.equal(errorSignature('Error: Session expired at 2026-12-12T18:19:48.484Z'), errorSignature('Error: Session expired at 2026-01-02T03:04:05+02:00'));
  assert.equal(errorSignature('Error: Session expired at 2026-12-12T18:19:48.484Z'), errorSignature('Error: Session expired at 2025-07-30 09:15'));
  assert.notEqual(errorSignature('Error: Session expired at 2026-12-12T18:19:48.484Z'), errorSignature('Error: Session created at 2026-12-12T18:19:48.484Z'));
});

test('url: the same network error on different URLs clusters; a different error does not', () => {
  assert.equal(errorSignature('Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:2/login'), errorSignature('Error: page.goto: net::ERR_CONNECTION_REFUSED at https://staging.example.com/checkout?step=3'));
  assert.notEqual(errorSignature('Error: page.goto: net::ERR_CONNECTION_REFUSED at http://127.0.0.1:2/login'), errorSignature('Error: page.goto: net::ERR_NAME_NOT_RESOLVED at http://127.0.0.1:2/login'));
});

test('host:port: addresses cluster; a different socket error does not', () => {
  assert.equal(errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:1'), errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED 10.0.12.5:3000'));
  assert.equal(errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:1'), errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED localhost:4310'));
  assert.notEqual(errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:1'), errorSignature('Error: apiRequestContext.get: connect ETIMEDOUT 127.0.0.1:1'));
});

test('nth: the index clusters, in both spellings; a different base locator does not', () => {
  assert.equal(errorSignature(visible("locator('li').nth(7)")), errorSignature(visible("locator('li').nth(9)")));
  assert.equal(errorSignature(visible("locator('li >> nth=7')")), errorSignature(visible("locator('li >> nth=0')")));
  assert.notEqual(errorSignature(visible("locator('li').nth(1)")), errorSignature(visible("locator('tr').nth(1)")));
});

test('#id-<digits>: generated ids (3+ digits) cluster; a different id stem does not', () => {
  assert.equal(errorSignature(visible("locator('#row-512')")), errorSignature(visible("locator('#row-48214')")));
  assert.equal(errorSignature(visible("locator('#item_123 .price')")), errorSignature(visible("locator('#item_4567 .price')")));
  assert.notEqual(errorSignature(visible("locator('#row-512')")), errorSignature(visible("locator('#col-512')")));
});

test('#id-<digits>: hand-written ids with one or two digits name different elements', () => {
  assert.notEqual(errorSignature(visible("locator('#tab-1')")), errorSignature(visible("locator('#tab-2')")));
  assert.notEqual(errorSignature(visible("locator('#step_1')")), errorSignature(visible("locator('#step_2')")));
  assert.notEqual(errorSignature(visible("locator('#col-1-header')")), errorSignature(visible("locator('#col-2-header')")));
});

test('a locator keeps the text, numbers and URLs the author wrote', () => {
  assert.notEqual(errorSignature(visible("getByText('Error 404')")), errorSignature(visible("getByText('Error 500')")));
  assert.notEqual(errorSignature(visible("getByText('Copyright 2025')")), errorSignature(visible("getByText('Copyright 2026')")));
  assert.notEqual(errorSignature(visible(`locator('a[href="https://x.test/login"]')`)), errorSignature(visible(`locator('a[href="https://x.test/logout"]')`)));
});

test('a long chained locator keeps its leaf: chains that differ only at the end stay distinct', () => {
  const chain = (leaf: string) => `getByRole('table', { name: 'Orders placed in the last thirty days' }).filter({ hasText: 'Pending review by the finance team' }).getByRole('row').getByRole('button', { name: '${leaf}' })`;
  assert.notEqual(errorSignature(visible(chain('Edit'))), errorSignature(visible(chain('Delete'))));
  assert.ok(errorSignature(visible(chain('Edit'))).length < 240 + 160 + 20);
});

test('host:port: an IPv6 loopback clusters with IPv4; a version number is not a host', () => {
  assert.equal(errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED ::1:4310'), errorSignature('Error: apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:4310'));
  assert.notEqual(errorSignature('Error: needs driver 1.2.3.4'), errorSignature('Error: needs driver 1.2.3.5'));
});

test('the locator separator in a first line does not read as a locator', () => {
  assert.equal(signatureTarget(errorSignature('Error: foo · locator: bar')), null);
});

test('a custom expect message line starting with "at" does not hide the Locator: line', () => {
  const msg = "Error: checkout button\nat checkout step\n\nexpect(locator).toBeVisible() failed\n\nLocator: getByRole('button', { name: 'Pay' })\n";
  assert.match(errorSignature(msg), /locator: getByRole\('button', \{ name: 'Pay' \}\)$/);
});

// Complexity, not speed (X-S11): the long runs of spaces that made the target reader
// quadratic. The growth check is shared with redact.test.ts (X-S10); see growth.ts for what it
// measures. errorTarget cuts each line to 4,000 characters before its regexes run, so the
// target shapes scale to 0.45 n: the long line (3,600 at n = 8,000) stays under the cut and a
// quadratic pattern inside the reader is caught where it would run. The first line is not cut
// in errorSignature (the reporter cuts it to ~4,000 before), so it scales to n, for the rules
// that normalize it. Absolute cost is X-S03's (P-5).
const spaces = (n: number) => ' '.repeat(Math.floor(n * 0.45));
const LONG_SPACES: Record<string, (n: number) => string> = {
  'Locator: line': (n) => `Error: expect(locator).toBeVisible() failed\n\nLocator: getByText('a${spaces(n)}b')\n`,
  'Call log entry': (n) => `TimeoutError: locator.click: Timeout 300ms exceeded.\nCall log:\n  - waiting for getByText('a${spaces(n)}b')\n`,
  'spaces before text': (n) => `Error: x\n${spaces(n)}x\n`,
  'spaces around Locator:': (n) => `Error: x\n${spaces(n / 2)}Locator: y${spaces(n / 2)}\n`,
  'long first line': (n) => `Error: a${' '.repeat(n)}b\n`,
};

test('reading the target grows linearly with the length of a line of spaces', () => {
  assertLinear(errorSignature, LONG_SPACES);
});

// No-op proofs for the guard above, each a regression modelled where it would sit:
// - the target regexes as they were before 3dbc26d (a lazy capture, then `\s*$`, backtracking
//   over every space of a run), run on each line after the same 4,000-character cut;
// - a trailing-space trim by regex on the first line, as a new LINE_RULES entry could be.
const MAX_LINE = 4000;
const QUADRATIC_READERS: Array<[reader: string, read: (message: string) => unknown, shape: string]> = [
  ['Locator: line reader from before 3dbc26d', (m) => m.split('\n').map((l) => /^\s*Locator:\s*(\S.*?)\s*$/.exec(l.slice(0, MAX_LINE))), 'Locator: line'],
  ['Call log entry reader from before 3dbc26d', (m) => m.split('\n').map((l) => /^\s*-\s+waiting for ((?:locator|getBy[A-Za-z]+|frameLocator)\(.*?)(?:\s+to be (?:visible|hidden|attached|detached))?\s*$/.exec(l.slice(0, MAX_LINE))), 'Call log entry'],
  ['first-line trailing-space rule', (m) => m.split('\n')[0]!.replace(/\s+$/, ''), 'long first line'],
];
for (const [reader, read, shape] of QUADRATIC_READERS) {
  test(`the growth guard fails on a quadratic ${reader}`, () => {
    const slow = (message: string) => {
      read(message);
      return errorSignature(message);
    };
    assert.throws(() => assertLinear(slow, { [shape]: LONG_SPACES[shape]! }), /superlinear/);
  });
}

test('a bare "Error:" prefix is dropped; an error class name like TimeoutError is kept whole', () => {
  assert.equal(errorSignature('Error: Order not found'), errorSignature('Order not found'));
  assert.match(errorSignature('TimeoutError: locator.click: Timeout 300ms exceeded.'), /^TimeoutError: locator\.click/);
  assert.notEqual(errorSignature('TimeoutError: page.goto: failed'), errorSignature('TypeError: page.goto: failed'));
});
