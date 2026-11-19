import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyAkaChain, parseAkaChain, type AkaStep } from '../src/akaParser.js';

// Every string in REAL was printed by Playwright 1.63 as an `aka` line of a strict-mode
// violation. Reproduce with examples/flaky-demo/scripts/harvest-aka.mjs.
const REAL: Array<[string, AkaStep[]]> = [
  ["getByTestId('submit-btn')", [{ method: 'getByTestId', args: ['submit-btn'] }]],
  ["getByRole('textbox', { name: 'Search…' })", [{ method: 'getByRole', args: ['textbox', { name: 'Search…' }] }]],
  ["getByRole('img', { name: 'Logo' })", [{ method: 'getByRole', args: ['img', { name: 'Logo' }] }]],
  ["getByText('x')", [{ method: 'getByText', args: ['x'] }]],
  ["getByText('It\\'s \"done\"')", [{ method: 'getByText', args: ['It\'s "done"'] }]],
  ["getByRole('heading', { name: 'Title' })", [{ method: 'getByRole', args: ['heading', { name: 'Title' }] }]],
  ["getByText('Save').first()", [{ method: 'getByText', args: ['Save'] }, { method: 'first', args: [] }]],
  ["getByText('Save').nth(2)", [{ method: 'getByText', args: ['Save'] }, { method: 'nth', args: [2] }]],
  ["getByRole('listitem').first()", [{ method: 'getByRole', args: ['listitem'] }, { method: 'first', args: [] }]],
  ["getByRole('listitem').nth(1)", [{ method: 'getByRole', args: ['listitem'] }, { method: 'nth', args: [1] }]],
  ["getByText('Saved items')", [{ method: 'getByText', args: ['Saved items'] }]],
  ["getByRole('button', { name: 'Don\\'t' })", [{ method: 'getByRole', args: ['button', { name: "Don't" }] }]],
  ["getByRole('button', { name: 'Say \"hi\"' })", [{ method: 'getByRole', args: ['button', { name: 'Say "hi"' }] }]],
  ["getByRole('checkbox', { name: 'Agree' })", [{ method: 'getByRole', args: ['checkbox', { name: 'Agree' }] }]],
  [
    "getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' })",
    [
      { method: 'getByRole', args: ['navigation', { name: 'Toolbar', exact: true }] },
      { method: 'getByRole', args: ['button', { name: 'Save' }] },
    ],
  ],
  [
    "getByRole('cell', { name: '1' }).nth(1)",
    [{ method: 'getByRole', args: ['cell', { name: '1' }] }, { method: 'nth', args: [1] }],
  ],
];

for (const [aka, expected] of REAL) {
  test(`parses real aka: ${aka}`, () => {
    assert.deepEqual(parseAkaChain(aka), expected);
  });
}

// Shapes Playwright's locator generator emits that the harvest pages did not trigger.
test('parses the remaining supported methods and literal kinds', () => {
  assert.deepEqual(parseAkaChain("getByLabel('Email', { exact: true })"), [{ method: 'getByLabel', args: ['Email', { exact: true }] }]);
  assert.deepEqual(parseAkaChain('getByPlaceholder("Search")'), [{ method: 'getByPlaceholder', args: ['Search'] }]);
  assert.deepEqual(parseAkaChain("getByTitle('Close')"), [{ method: 'getByTitle', args: ['Close'] }]);
  assert.deepEqual(parseAkaChain("getByAltText('Logo')"), [{ method: 'getByAltText', args: ['Logo'] }]);
  assert.deepEqual(parseAkaChain("getByRole('heading', { name: 'Title', level: 2 })"), [{ method: 'getByRole', args: ['heading', { name: 'Title', level: 2 }] }]);
  assert.deepEqual(parseAkaChain("locator('li:nth-child(2) > a[href=\"/x\"]').last()"), [
    { method: 'locator', args: ['li:nth-child(2) > a[href="/x"]'] },
    { method: 'last', args: [] },
  ]);
});

test('parses regex literals, including a slash inside a character class', () => {
  const steps = parseAkaChain("locator('div').filter({ hasText: /^Save [/]? all$/i })");
  assert.ok(steps);
  const opts = steps[1]!.args[0] as { hasText: RegExp };
  assert.ok(opts.hasText instanceof RegExp);
  assert.equal(opts.hasText.source, '^Save [/]? all$');
  assert.equal(opts.hasText.flags, 'i');

  const byText = parseAkaChain('getByText(/save\\/all/)');
  assert.ok(byText);
  assert.equal((byText[0]!.args[0] as RegExp).source, 'save\\/all');
});

const HOSTILE: Array<[string, string]> = [
  ['statement injection through an accessible name', "getByRole('button', { name: ''); process.exit(1); //' })"],
  ['template literal', 'getByText(`${process.exit(1)}`)'],
  ['nested call as an argument', "getByText(String(process.exit(1)))"],
  ['nested locator as an option value', "locator('a').filter({ has: page.locator('b') })"],
  ['method outside the allowlist', "constructor('return process')()"],
  ['evaluate on a valid chain', "getByRole('button').evaluate('process.exit(1)')"],
  ['computed member access', "getByRole('button')['constructor']('return process')()"],
  ['prototype key in options', "locator('a').filter({ __proto__: 'x' })"],
  ['chain that starts with a Locator-only method', "filter({ hasText: 'x' })"],
  ['unknown option key', "getByRole('button', { name: 'Save', toString: 'x' })"],
  ['trailing statement', "getByText('a'); process.exit(1)"],
  ['unterminated string', "getByText('a"],
  ['string concatenation', "getByText('a' + process.env.HOME)"],
  ['spread / identifier argument', 'getByText(...args)'],
  ['wrong argument type', 'getByText(\'a\').nth("1")'],
  ['extra arguments', "getByTestId('a', 'b')"],
  ['empty input', ''],
];

for (const [why, aka] of HOSTILE) {
  test(`rejects ${why}`, () => {
    assert.equal(parseAkaChain(aka), null);
  });
}

test('length cap: 2000 characters parse, 2001 are rejected', () => {
  const wrap = (n: number) => `getByText('${'a'.repeat(n - "getByText('')".length)}')`;
  assert.equal(wrap(2000).length, 2000);
  assert.ok(parseAkaChain(wrap(2000)));
  assert.equal(parseAkaChain(wrap(2001)), null);
});

test('string escapes: the ones JSON.stringify emits parse, others are rejected', () => {
  assert.deepEqual(parseAkaChain("getByText('a\\bq\\fz\\n\\u00e9')"), [{ method: 'getByText', args: ['a\bq\fz\né'] }]);
  assert.equal(parseAkaChain("getByText('\\x41')"), null);
  assert.equal(parseAkaChain("getByText('\\u{41}')"), null);
});

test('numbers: plain non-negative safe integers only', () => {
  assert.deepEqual(parseAkaChain("getByText('a').nth(0)"), [{ method: 'getByText', args: ['a'] }, { method: 'nth', args: [0] }]);
  for (const bad of ['-1', '007', '1.5', '1e3', '0x10', '1n', '9'.repeat(400), '9007199254740993']) {
    assert.equal(parseAkaChain(`getByText('a').nth(${bad})`), null, bad);
  }
});

test('option objects: a key may appear once', () => {
  assert.ok(parseAkaChain("getByRole('button', { name: 'a', exact: true })"));
  assert.equal(parseAkaChain("getByRole('button', { name: 'a', name: 'b' })"), null);
});

test('regex literals: flags end the literal, member access after them is rejected', () => {
  assert.ok(parseAkaChain('getByText(/a/i)'));
  assert.equal(parseAkaChain('getByText(/a/i.constructor)'), null);
  assert.equal(parseAkaChain('getByText(/a/.source)'), null);
});

test('a chain is one line: a newline between calls is rejected', () => {
  assert.ok(parseAkaChain("getByText('a').first()"));
  assert.equal(parseAkaChain("getByText('a')\n.first()"), null);
});

test('applyAkaChain calls the Locator methods directly, in order', () => {
  const calls: Array<[string, unknown[]]> = [];
  const fake = (): unknown =>
    new Proxy({}, { get: (_t, prop) => (...args: unknown[]) => { calls.push([String(prop), args]); return fake(); } });
  const steps = parseAkaChain("getByRole('navigation', { name: 'Toolbar', exact: true }).getByRole('button', { name: 'Save' }).nth(1)");
  assert.ok(steps);
  applyAkaChain(fake() as never, steps);
  assert.deepEqual(calls, [
    ['getByRole', ['navigation', { name: 'Toolbar', exact: true }]],
    ['getByRole', ['button', { name: 'Save' }]],
    ['nth', [1]],
  ]);
});
