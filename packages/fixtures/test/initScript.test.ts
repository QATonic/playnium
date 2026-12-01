import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script, runInNewContext } from 'node:vm';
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

// Runs the real script in a bare VM realm. A fake `window` with no DOM: the script only needs
// a clock, `fetch`, `history` and `addEventListener` for the request bookkeeping tested here.
function loadScript() {
  let now = 0;
  const open = new Map<string, () => void>();
  const sandbox: Record<string, unknown> = {
    performance: { now: () => now },
    document: { documentElement: null, addEventListener() {} },
    history: { pushState() {}, replaceState() {} },
    location: { href: 'http://localhost/' },
    console,
    addEventListener() {},
    fetch: (url: string) => new Promise((resolve) => open.set(url, () => resolve({ ok: true }))),
  };
  sandbox.window = sandbox;
  runInNewContext(PLAYNIUM_INIT_SCRIPT, sandbox);
  const p = sandbox.__playnium as { setIgnore(p: string[]): void; pending(): string[]; quietFor(): number };
  return {
    p,
    request: (url: string) => { void (sandbox.fetch as (u: string) => Promise<unknown>)(url); },
    // setImmediate is not a wait: it lets the fetch wrapper's queued .then run first.
    finish: async (url: string) => { open.get(url)!(); await new Promise((r) => setImmediate(r)); },
    advance: (ms: number) => { now += ms; },
  };
}

test('setIgnore drops a matching request that was already in flight (M1-S12)', () => {
  const page = loadScript();
  page.request('/api/longpoll?cursor=1'); // opened during load, before any pattern was known
  page.request('/api/data');
  assert.deepEqual([...page.p.pending()], ['/api/longpoll', '/api/data']);
  page.p.setIgnore(['/api/longpoll']);
  assert.deepEqual([...page.p.pending()], ['/api/data']);
});

test('a dropped request ending later does not restart the quiet window', async () => {
  const page = loadScript();
  page.request('/api/longpoll');
  page.p.setIgnore(['/api/longpoll']);
  page.advance(1000);
  await page.finish('/api/longpoll');
  assert.equal(page.p.quietFor(), 1000);
  // Contrast: a tracked request ending is activity.
  page.request('/api/data');
  page.advance(500);
  await page.finish('/api/data');
  assert.equal(page.p.quietFor(), 0);
});

test('a request the patterns did not match stays pending', () => {
  const page = loadScript();
  page.request('/api/orders');
  page.p.setIgnore(['/api/longpoll']);
  assert.deepEqual([...page.p.pending()], ['/api/orders']);
});
