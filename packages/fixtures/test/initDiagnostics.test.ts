import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { PLAYNIUM_INIT_SCRIPT } from '../src/initScript.js';
import { appendToMessage, renderIdleDiagnostics, type IdleDiagnostics } from '../src/appIdle.js';

// M1-S08: the page-side bookkeeping behind appIdle's timeout message, run in a bare VM
// realm with fake EventSource, WebSocket and MutationObserver.
function loadScript(extra: Record<string, unknown> = {}) {
  let now = 0;
  let observe: ((records: Array<{ type: string; target: unknown }>) => void) | undefined;
  class FakeStream {
    readyState = 1;
    constructor(public url: string) {}
    close() { this.readyState = 3; }
    static CLOSED = 2;
  }
  class FakeEventSource extends FakeStream { override close() { this.readyState = 2; } }
  const documentElement = {};
  const sandbox: Record<string, unknown> = {
    performance: { now: () => now },
    document: { documentElement, body: {}, addEventListener() {} },
    history: { pushState() {}, replaceState() {} },
    location: { href: 'http://localhost/' },
    console,
    addEventListener() {},
    fetch: () => new Promise(() => {}),
    EventSource: FakeEventSource,
    WebSocket: FakeStream,
    MutationObserver: class { constructor(cb: typeof observe) { observe = cb; } observe() {} },
  };
  Object.assign(sandbox, extra);
  sandbox.window = sandbox;
  runInNewContext(PLAYNIUM_INIT_SCRIPT, sandbox);
  const raw = sandbox.__playnium as { setIgnore(p: string[]): void; setLongLived(ms: number): void; diagnostics(q: number): IdleDiagnostics };
  // Objects from the VM realm have other prototypes: compare them as plain data.
  const p = { ...raw, diagnostics: (q: number) => JSON.parse(JSON.stringify(raw.diagnostics(q))) as IdleDiagnostics };
  return {
    p,
    sandbox,
    open: (kind: 'EventSource' | 'WebSocket', url: string) => new (sandbox[kind] as new (u: string) => FakeStream)(url),
    fetch: (url: string) => { void (sandbox.fetch as (u: string) => unknown)(url); },
    mutate: (n: number) => observe!(Array.from({ length: n }, () => ({ type: 'childList', target: {} }))),
    advance: (ms: number) => { now += ms; },
    FakeEventSource,
  };
}

test('open streams are listed with their URL (no query), closed ones are not', () => {
  const page = loadScript();
  const es = page.open('EventSource', '/events?token=secret');
  const ws = page.open('WebSocket', 'ws://localhost/live');
  assert.deepEqual(page.p.diagnostics(250).streams, [{ kind: 'EventSource', url: '/events' }, { kind: 'WebSocket', url: 'ws://localhost/live' }]);
  es.close();
  assert.deepEqual(page.p.diagnostics(250).streams, [{ kind: 'WebSocket', url: 'ws://localhost/live' }]);
  ws.close();
  assert.deepEqual(page.p.diagnostics(250).streams, []);
});

test('the stream constructors read through: instanceof and statics still work', () => {
  const page = loadScript();
  const es = page.open('EventSource', '/events');
  assert.ok(es instanceof page.FakeEventSource);
  assert.ok(es instanceof (page.sandbox.EventSource as typeof page.FakeEventSource));
  assert.equal((page.sandbox.EventSource as typeof page.FakeEventSource).CLOSED, 2);
});

test('at most 100 streams are remembered', () => {
  const page = loadScript();
  for (let i = 0; i < 150; i++) page.open('WebSocket', `ws://localhost/${i}`);
  const streams = page.p.diagnostics(250).streams;
  assert.equal(streams.length, 100);
  assert.equal(streams.at(-1)!.url, 'ws://localhost/149');
});

test('pending, long-lived and ignored requests are told apart; patterns are kept as written', () => {
  const page = loadScript();
  page.p.setLongLived(1000);
  page.fetch('/api/longpoll');
  page.advance(2000);
  page.fetch('/api/data');
  page.fetch('/api/heartbeat');
  page.p.setIgnore(['/api/heartbeat', '(']); // an invalid pattern is dropped
  const d = page.p.diagnostics(250);
  assert.deepEqual(d.pending, ['/api/data']);
  assert.deepEqual(d.longLived, ['/api/longpoll']);
  assert.deepEqual(d.ignore, ['/api/heartbeat']);
  assert.equal(d.longLivedMs, 1000);
});

test('mutations are counted in the last quietMs only', () => {
  const page = loadScript();
  page.mutate(5);
  page.advance(1000);
  page.mutate(2);
  page.advance(100);
  assert.equal(page.p.diagnostics(250).mutations, 2);
  assert.equal(page.p.diagnostics(5000).mutations, 7);
  assert.equal(page.p.diagnostics(250).quietForMs, 100);
});

test('the timeout message names each part', () => {
  const text = renderIdleDiagnostics({
    pending: [], longLived: ['/api/longpoll'], streams: [{ kind: 'EventSource', url: '/events' }],
    mutations: 3, quietForMs: 40, ignore: ['/api/heartbeat'], longLivedMs: 15000,
  }, 10000);
  assert.match(text, /pending fetch\/XHR: none/);
  assert.match(text, /open streams \(not waited on\): EventSource \/events/);
  assert.match(text, /long-lived requests, over 15000 ms \(not waited on\): \/api\/longpoll/);
  assert.match(text, /DOM mutations in the last 10000 ms: about 3 \(quiet for 40 ms, needs 10000 ms\)/);
  assert.match(text, /ignored patterns: \/api\/heartbeat/);
});

test('constructor identity and subclassing survive the Proxy', () => {
  const page = loadScript();
  const WS = page.sandbox.WebSocket as new (u: string) => { constructor: unknown; readyState: number };
  const ws = new WS('ws://localhost/a');
  assert.equal(ws.constructor, WS);
  // A subclass of the wrapped constructor is still counted, and is still the subclass.
  const Sub = runInNewContext('(class Sub extends WebSocket { tag() { return 1; } })', page.sandbox) as new (u: string) => { tag(): number };
  const sub = new Sub('ws://localhost/sub');
  assert.equal(sub.tag(), 1);
  assert.ok(sub instanceof (WS as unknown as typeof Sub));
  assert.deepEqual(page.p.diagnostics(250).streams.map((x) => x.url), ['ws://localhost/a', 'ws://localhost/sub']);
});

test('at the limit, closed streams go first: an old open WebSocket is kept', () => {
  const page = loadScript();
  page.open('WebSocket', 'ws://localhost/live');
  for (let i = 0; i < 150; i++) page.open('EventSource', `/events/${i}`).close();
  assert.deepEqual(page.p.diagnostics(250).streams, [{ kind: 'WebSocket', url: 'ws://localhost/live' }]);
});

test('without WeakRef, streams are still listed', () => {
  const page = loadScript({ WeakRef: undefined });
  const es = page.open('EventSource', '/events');
  assert.deepEqual(page.p.diagnostics(250).streams, [{ kind: 'EventSource', url: '/events' }]);
  es.close();
  assert.deepEqual(page.p.diagnostics(250).streams, []);
});

test('appendToMessage keeps message and stack in step, for V8 and for Playwright stacks', () => {
  const v8 = new Error('Timeout 500ms exceeded.');
  appendToMessage(v8, 'EXTRA');
  assert.equal(v8.message, 'Timeout 500ms exceeded.\n\nEXTRA');
  assert.ok(v8.stack!.startsWith('Error: Timeout 500ms exceeded.\n\nEXTRA\n    at '), v8.stack);
  // Playwright 1.63 starts the stack with the bare message, prefixed by the API call.
  const pw = new Error('page.waitForFunction: Timeout 500ms exceeded.');
  pw.stack = 'page.waitForFunction: Timeout 500ms exceeded.\n    at appIdle (appIdle.ts:1:1)';
  appendToMessage(pw, 'EXTRA');
  assert.equal(pw.stack, 'page.waitForFunction: Timeout 500ms exceeded.\n\nEXTRA\n    at appIdle (appIdle.ts:1:1)');
  // A stack in some other shape is left alone.
  const other = new Error('x');
  other.stack = 'something else';
  appendToMessage(other, 'EXTRA');
  assert.equal(other.stack, 'something else');
});

test('with waitForDom off, quiet time is not reported as required', () => {
  const d: IdleDiagnostics = { pending: ['/api/x'], longLived: [], streams: [], mutations: 0, quietForMs: 5, ignore: [], longLivedMs: 15000 };
  assert.match(renderIdleDiagnostics(d, 250, false), /quiet for 5 ms, not required: waitForDom is off/);
  assert.match(renderIdleDiagnostics(d, 250), /quiet for 5 ms, needs 250 ms/);
});
