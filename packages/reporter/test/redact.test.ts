import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRedactor } from '../src/redact.js';
import { FAKE_JWT } from './fakes.js';

const redact = createRedactor();

// One [positive, expected] and one near-miss negative per builtin. A negative is text that
// looks like the secret at a glance and must come back unchanged.
const BUILTINS: Array<{ kind: string; positive: [string, string]; negative: string }> = [
  {
    kind: 'jwt',
    positive: [`Unexpected response: {"session":"${FAKE_JWT}"}`, 'Unexpected response: {"session":"[redacted:jwt]"}'],
    negative: 'Could not decode eyJhbGciOiJIUzI1NiJ9.payload.signature', // second segment is not a JSON object
  },
  {
    kind: 'bearer',
    positive: ['401 for header Authorization: Bearer abc123DEF456ghi789', '401 for header Authorization: [redacted:bearer]'],
    negative: 'Bearer token missing from request',
  },
  {
    kind: 'basic',
    positive: ['Proxy rejected Basic dXNlcjpwYXNzd29yZA==', 'Proxy rejected [redacted:basic]'],
    negative: 'Basic authentication failed',
  },
  {
    kind: 'aws-key',
    positive: ['S3 denied access for AKIAIOSFODNN7EXAMPLE', 'S3 denied access for [redacted:aws-key]'],
    negative: 'S3 denied access for AKIAIOSFODNN7EXAMPL', // one character short
  },
  {
    kind: 'query',
    positive: [
      'GET https://api.test/v1/items?user=7&access_token=s3cr3t.value&page=2 failed',
      'GET https://api.test/v1/items?user=7&access_token=[redacted:query]&page=2 failed',
    ],
    negative: 'GET https://api.test/v1/items?sort=key&tokens_per_page=10 failed', // "key" is a value; the name only starts with "token"
  },
  {
    kind: 'credentials',
    positive: ['connect ECONNREFUSED postgres://admin:hunter2@db.internal:5432/app', 'connect ECONNREFUSED postgres://[redacted:credentials]@db.internal:5432/app'],
    negative: 'GET http://localhost:4310/users/@me failed',
  },
  {
    kind: 'email',
    positive: ['Login failed for jane.doe+e2e@example.co.uk', 'Login failed for [redacted:email]'],
    negative: "Cannot find module '@playwright/test' as user@localhost",
  },
];

for (const { kind, positive: [input, expected], negative } of BUILTINS) {
  test(`builtin ${kind}: redacts`, () => assert.equal(redact(input), expected));
  test(`builtin ${kind}: leaves a near miss alone`, () => assert.equal(redact(negative), negative));
}

test('builtin query: covers ?token= and ?key= and stops at the next parameter', () => {
  assert.equal(redact('/cb?token=abc123&next=/home'), '/cb?token=[redacted:query]&next=/home');
  assert.equal(redact('/maps?key=AIzaFake_123#top'), '/maps?key=[redacted:query]#top');
});

test('every occurrence on a line is redacted, not just the first', () => {
  assert.equal(redact('a@example.com invited b@example.com'), '[redacted:email] invited [redacted:email]');
});

test('custom patterns run after builtins and see their output', () => {
  // The custom pattern matches text that only exists once the email builtin has run.
  const r = createRedactor({ patterns: [/for \[redacted:email\]/] });
  assert.equal(r('Login failed for jane@example.com'), 'Login failed [redacted:custom]');
});

test('custom patterns replace every match, with or without the g flag', () => {
  const r = createRedactor({ patterns: [/ORD-\d+/, /tenant-\w+/g] });
  assert.equal(r('ORD-1 and ORD-22 for tenant-acme'), '[redacted:custom] and [redacted:custom] for [redacted:custom]');
  // A redactor is reused for every test in a run; a /g pattern must not carry lastIndex over.
  assert.equal(r('ORD-1 for tenant-acme'), '[redacted:custom] for [redacted:custom]');
});

test('builtins: false leaves only the custom patterns', () => {
  const r = createRedactor({ builtins: false, patterns: [/ORD-\d+/] });
  assert.equal(r('ORD-9 for jane@example.com'), '[redacted:custom] for jane@example.com');
});

test('a custom pattern that can match nothing does not shred the text', () => {
  const r = createRedactor({ builtins: false, patterns: [/x*/] });
  assert.equal(r('axxb'), 'a[redacted:custom]b');
});

test('a pattern that is not a RegExp is rejected up front', () => {
  assert.throws(() => createRedactor({ patterns: ['secret' as unknown as RegExp] }), /redact\.patterns\[0\] must be a RegExp/);
});
