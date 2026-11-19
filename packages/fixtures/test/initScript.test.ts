import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { PLAYNIUM_INIT_SCRIPT } from '../src/initScript.js';

// docs/security.md T-3: the wrappers see every request the app makes, and may keep its URL
// only. This is a grep over the source file (comments included), so the rule cannot be
// broken quietly. `document.body` / `<body>` are the allowed uses of the word: the DOM node
// the mutation observer skips, not request data.
const source = readFileSync(new URL('../src/initScript.ts', import.meta.url), 'utf8')
  .replaceAll('document.body', '')
  .replaceAll('<body>', '');

const FORBIDDEN: Array<[string, RegExp]> = [
  ['request/response headers', /headers?\b/i],
  ['request/response bodies', /\b(body|bodies)\b/i],
  ['XHR response accessors', /\b(responseText|responseXML|responseURL|response)\b/],
  ['fetch init argument', /\binit\b/],
  ['body readers', /\.(json|text|blob|arrayBuffer|formData|clone)\s*\(/],
  ['credentials', /\b(cookie|authorization|credentials)\b/i],
];

for (const [what, re] of FORBIDDEN) {
  test(`initScript.ts never references ${what}`, () => {
    const hit = source.split('\n').find((line) => re.test(line));
    assert.equal(hit, undefined, `found: ${hit?.trim()}`);
  });
}

test('the grep is live: it flags a line that reads a header', () => {
  const [, re] = FORBIDDEN[0]!;
  assert.ok(re.test("const auth = init.headers['authorization'];"));
});

test('the injected script is valid JavaScript and declares contract version 1', () => {
  // Parse only (never run): a stray backtick or bad escape in the template would
  // otherwise surface as a silent no-op in every page.
  assert.doesNotThrow(() => new Script(PLAYNIUM_INIT_SCRIPT));
  assert.match(PLAYNIUM_INIT_SCRIPT, /__v: 1,/);
});
