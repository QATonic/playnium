import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { base32Decode, totp, totpAt } from '../src/totp.js';

// M1-S04: RFC 6238 Appendix B. The seeds are the ASCII strings below; as base32 secrets:
const b32 = (ascii: string) => {
  const A = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  let bits = '';
  for (const byte of Buffer.from(ascii)) bits += byte.toString(2).padStart(8, '0');
  let out = '';
  for (let i = 0; i < bits.length; i += 5) out += A[parseInt(bits.slice(i, i + 5).padEnd(5, '0'), 2)];
  return out + '='.repeat((8 - (out.length % 8)) % 8);
};
const SEEDS = {
  sha1: b32('12345678901234567890'),
  sha256: b32('12345678901234567890123456789012'),
  sha512: b32('1234567890123456789012345678901234567890123456789012345678901234'),
} as const;
// time, SHA-1, SHA-256, SHA-512 (8 digits)
const VECTORS: Array<[number, string, string, string]> = [
  [59, '94287082', '46119246', '90693936'],
  [1111111109, '07081804', '68084774', '25091201'],
  [1111111111, '14050471', '67062674', '99943326'],
  [1234567890, '89005924', '91819424', '93441116'],
  [2000000000, '69279037', '90698825', '38618901'],
  [20000000000, '65353130', '77737706', '47863826'],
];

test('RFC 6238 Appendix B vectors: SHA-1, SHA-256 and SHA-512, 8 digits', () => {
  assert.equal(SEEDS.sha1, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  for (const [t, sha1, sha256, sha512] of VECTORS) {
    assert.equal(totpAt(SEEDS.sha1, t, { digits: 8 }), sha1, `sha1 @ ${t}`);
    assert.equal(totpAt(SEEDS.sha256, t, { digits: 8, algorithm: 'sha256' }), sha256, `sha256 @ ${t}`);
    assert.equal(totpAt(SEEDS.sha512, t, { digits: 8, algorithm: 'sha512' }), sha512, `sha512 @ ${t}`);
  }
});

test('6 digits by default: the last 6 of the 8-digit code', () => {
  assert.equal(totpAt(SEEDS.sha1, 59), '287082');
  assert.equal(totpAt(SEEDS.sha1, 1111111109), '081804'); // leading zero kept
});

test('the period changes which step a time falls in', () => {
  assert.equal(totpAt(SEEDS.sha1, 59, { period: 60 }), totpAt(SEEDS.sha1, 0)); // step 0 either way
  assert.notEqual(totpAt(SEEDS.sha1, 59, { period: 60 }), totpAt(SEEDS.sha1, 59));
});

test('base32 with or without padding, any case, spaces and dashes: the same key', () => {
  const key = base32Decode(SEEDS.sha1);
  assert.equal(key.toString(), '12345678901234567890');
  for (const variant of ['GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', 'gezd gnbv gy3t qojq gezd gnbv gy3t qojq', ' GEZD-GNBV-GY3T-QOJQ\nGEZD-GNBV-GY3T-QOJQ ']) {
    assert.deepEqual(base32Decode(variant), key, variant);
  }
  // A secret whose length needs padding.
  assert.equal(base32Decode('MZXW6===').toString(), 'foo');
  assert.equal(base32Decode('MZXW6').toString(), 'foo');
});

test('a bad secret or option is an error that never quotes the secret', () => {
  for (const bad of ['', '   ', 'NOT-BASE32-1!', 'secret0189', 'A', 'ABC', 'ABCDEF', 'ıııııııı']) {
    assert.throws(() => totpAt(bad, 0), (e: Error) => e.message.startsWith('[playnium] totp:') && (bad.trim() === '' || !e.message.includes(bad.trim())));
  }
  assert.throws(() => totpAt(SEEDS.sha1, 0, { digits: 4 }), /digits/);
  assert.throws(() => totpAt(SEEDS.sha1, 0, { digits: 9 }), /digits must be 6, 7 or 8/);
  // An unset environment variable passed through: a clear error, not a TypeError.
  assert.throws(() => totpAt(undefined as unknown as string, 0), /\[playnium\] totp: the secret must be a string, got undefined/);
  assert.equal(totpAt(SEEDS.sha1, 59, null as unknown as undefined), '287082');
  assert.throws(() => totpAt(SEEDS.sha1, 0, { period: 0 }), /period/);
  assert.throws(() => totpAt(SEEDS.sha1, 0, { algorithm: 'md5' as 'sha1' }), /algorithm/);
});

test('totp() uses the clock: it equals totpAt(now)', () => {
  const before = totpAt(SEEDS.sha1, Date.now() / 1000);
  const code = totp(SEEDS.sha1);
  const after = totpAt(SEEDS.sha1, Date.now() / 1000);
  assert.ok(code === before || code === after);
  assert.match(code, /^\d{6}$/);
});

test('the source reads no environment variable and logs nothing', () => {
  const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'totp.ts'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, ''); // code only: the doc example shows process.env
  assert.ok(!/process\.env|console\./.test(src));
});
