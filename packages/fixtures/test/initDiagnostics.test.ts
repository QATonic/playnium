import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { PLAYNIUM_INIT_SCRIPT } from '../src/initScript.js';
import { renderIdleDiagnostics, type IdleDiagnostics } from '../src/appIdle.js';

// M1-S08: the page-side bookkeeping behind appIdle's timeout message, run in a bare VM
// realm with fake EventSource, WebSocket and MutationObserver.
function loadScript() {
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
  assert.match(text, /DOM mutations in the last 10000 ms: 3 \(quiet for 40 ms, needs 10000 ms\)/);
  assert.match(text, /ignored patterns: \/api\/heartbeat/);
});
