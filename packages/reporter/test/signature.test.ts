import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorSignature } from '../src/signature.js';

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
