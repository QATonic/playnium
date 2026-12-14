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

// Found in review: each input below came back unchanged, or partly redacted, in the first version.
const REVIEW: Array<[why: string, input: string, expected: string]> = [
  ['jwt glued to a word character', `cookie session_${FAKE_JWT}`, 'cookie session_[redacted:jwt]'],
  ['jwt inside percent-encoded quotes', `GET /x?state=%22${FAKE_JWT}%22 failed`, 'GET /x?state=%22[redacted:jwt]%22 failed'],
  ['bearer with an encoded space', 'GET /x?h=Bearer%20abc123DEF456ghi789', 'GET /x?h=[redacted:bearer]'],
  ['bearer value with an encoded slash', 'Bearer abcdefgh1%2Fsecretrest', '[redacted:bearer]'],
  ['aws key glued to an underscore', 'env AWS_AKIAIOSFODNN7EXAMPLE', 'env AWS_[redacted:aws-key]'],
  ['credentials with an empty user name', 'redis://:hunter2@redis:6379/0', 'redis://[redacted:credentials]@redis:6379/0'],
  ['credentials with @ and / in the password', 'postgres://admin:p@ss/word@db.internal/app', 'postgres://[redacted:credentials]@db.internal/app'],
  ['credentials with no password part', 'https://tok3nSecret@localhost:8080/', 'https://[redacted:credentials]@localhost:8080/'],
  ['fragment parameter (OAuth implicit flow)', 'https://app.test/cb#access_token=ya29.a0AfH6_opaque-1234&token_type=bearer', 'https://app.test/cb#access_token=[redacted:query]&token_type=bearer'],
  ['form body', 'POST /login body: password=hunter2&user=bob', 'POST /login body: password=[redacted:query]&user=bob'],
  ['pass, session ids, authorization, otp', '?pass=a1&session_id=b2&PHPSESSID=c3&jsessionid=D4&authorization=e5&otp=123456', '?pass=[redacted:query]&session_id=[redacted:query]&PHPSESSID=[redacted:query]&jsessionid=[redacted:query]&authorization=[redacted:query]&otp=[redacted:query]'],
  ['html-escaped separator', '?a=1&amp;token=SECRETVALUE', '?a=1&amp;token=[redacted:query]'],
  ['bracketed parameter name', '?user[password]=hunter2', '?user[password]=[redacted:query]'],
  ['quote inside a value', "?password=hun'ter2&x=1", '?password=[redacted:query]&x=1'],
  ['percent-encoded email', '?email=jane%40example.com', '?email=[redacted:email]'],
  ['email with a non-ASCII local part', 'no user jöhn@example.com', 'no user [redacted:email]'],
];
for (const [why, input, expected] of REVIEW) {
  test(`redacts: ${why}`, () => assert.equal(redact(input), expected));
}

const KEPT: Array<[why: string, input: string]> = [
  ['a port and an @ in the path are not credentials', 'GET http://localhost:4310?user=@me failed'],
  ['a long plain word after Basic', 'Basic internationalization error'],
  ['a name that merely contains a secret word', 'GET /search?zipcode=90210&keyboard=us'],
];
for (const [why, input] of KEPT) {
  test(`keeps: ${why}`, () => assert.equal(redact(input), input));
}

// Worst-case line shapes, each `n` characters long. Dotted and hyphenated runs made the
// first email and credentials rules quadratic (24–47 ms on 4,000 characters).
const WORST_CASE: Record<string, (n: number) => string> = {
  dotted: (n) => 'a.'.repeat(n / 2),
  hyphenated: (n) => 'a-'.repeat(n / 2),
  'email-like': (n) => 'a.'.repeat(n / 4) + '@' + 'a.'.repeat(n / 4 - 1) + '1',
  'x:// runs': (n) => 'x://'.repeat(n / 4),
};

// Complexity, not speed: a wall-clock limit failed the gate on a busy machine (X-S10). Nothing
// in the gate bounds redact's absolute cost; that is a benchmark's job (X-S03).
//
// One pair of samples times the short line STEP times, then a line STEP times longer once:
// the same number of characters, so the pair's ratio is about 1 for linear rules and about
// STEP for a quadratic one (5–6.5 measured: the linear builtins dilute it). The two halves
// of a pair run back to back, so they share the machine's load and the core's speed; the
// median of SAMPLES pairs drops the pairs a burst of load or a core switch landed in.
// The short line is 1,000 characters: below ~800 the bounded windows in the credentials
// rule are not yet full and the current rules look superlinear.
// Measured (X-S10 Notes; Node 26, 12 cores), median per measurement: current rules ~0.9–1.7,
// the quadratic rules from before 77dd65b ~4.7–6.6, idle and under load.
//
// Blind spots: a quadratic rule is caught only once its cost at 1,000 characters is ≥ ~0.4×
// the linear rules' cost, ((L + 8Q) / (L + Q) ≥ 3, for a shape whose baseline is 1; on
// `x:// runs` it is already ~1.3), and only on a shape that triggers it; a rule with a window
// under ~1,000 characters looks linear here. Each new linear builtin dilutes the ratio a
// little more; the proofs below go red if that ever hides the old rules. Absolute cost is
// not checked at all (see X-S03 Notes).
const SHORT = 1000;
const STEP = 8;
const SAMPLES = 7;
const MAX_GROWTH = 3;
// False failures are what made the old guard a P0, so a shape fails only if every
// measurement exceeds MAX_GROWTH. A quadratic rule does that every time.
const MEASUREMENTS = 3;

function growth(fn: (text: string) => string, line: (n: number) => string): number {
  const short = line(SHORT);
  const long = line(SHORT * STEP);
  fn(short);
  fn(long); // warm up: compile the regexes and the replacer before timing anything
  const ratios: number[] = [];
  for (let i = 0; i < SAMPLES; i++) {
    let started = performance.now();
    for (let j = 0; j < STEP; j++) fn(short);
    const shortTime = performance.now() - started;
    started = performance.now();
    fn(long);
    ratios.push((performance.now() - started) / shortTime);
  }
  return ratios.sort((a, b) => a - b)[SAMPLES >> 1]!;
}

/** Throws unless `fn` scales about linearly on every worst-case shape. */
function assertLinear(fn: (text: string) => string, shapes: Record<string, (n: number) => string> = WORST_CASE): void {
  for (const [shape, line] of Object.entries(shapes)) {
    const seen: number[] = [];
    for (let m = 0; m < MEASUREMENTS; m++) {
      seen.push(growth(fn, line));
      if (seen.at(-1)! < MAX_GROWTH) break;
    }
    const ratios = seen.map((r) => r.toFixed(1)).join(', ');
    assert.ok(seen.at(-1)! < MAX_GROWTH, `${shape}: ${STEP}x longer line costs ${ratios}x the time per character (limit ${MAX_GROWTH}x): superlinear`);
  }
}

test('redact time grows linearly with line length on worst-case lines', () => {
  assertLinear(redact);
});

// No-op proof for the guard above: the rules as they were before 77dd65b, which were
// quadratic on these shapes, must fail it. Each runs as a custom pattern after the builtins.
const QUADRATIC: Array<[rule: string, pattern: RegExp, shape: string]> = [
  ['email', /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/, 'dotted'],
  ['credentials', /\b([a-z][a-z0-9+.-]*:\/\/)[^\/\s:@]+:[^\/\s@]+@/i, 'hyphenated'],
];
for (const [rule, pattern, shape] of QUADRATIC) {
  test(`the growth guard fails on the quadratic ${rule} rule from before 77dd65b`, () => {
    const slow = createRedactor({ patterns: [pattern] });
    assert.throws(() => assertLinear(slow, { [shape]: WORST_CASE[shape]! }), /superlinear/);
  });
}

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

test('a sticky custom pattern still matches anywhere on the line', () => {
  const r = createRedactor({ builtins: false, patterns: [/ORD-\d+/y] });
  assert.equal(r('x ORD-1 and ORD-22'), 'x [redacted:custom] and [redacted:custom]');
});

test('redact: null behaves like the default', () => {
  assert.equal(createRedactor(null)('for a@example.com'), 'for [redacted:email]');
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
