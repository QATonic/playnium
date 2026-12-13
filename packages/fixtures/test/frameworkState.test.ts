import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { FRAMEWORK_STATE } from '../src/frameworkState.js';

// The rule ships as page-side source; load that exact string here (test code only — packages'
// src never evaluates strings) and drive it with a fake document. M1-S13: ids say where to
// look, fingerprints say a framework is there.
type Node = Record<string, unknown> & { children?: Node[]; descendants?: Node[]; attrs?: Record<string, string> };
type State = { status: string; detector?: string; fingerprint?: string };
const inPage = runInNewContext(`${FRAMEWORK_STATE}; frameworkState`) as (d: unknown, w: unknown) => State;
// Copied into this realm: objects built inside the vm context carry its Object prototype.
const frameworkState = (d: unknown, w: unknown): State => ({ ...inPage(d, w) });

const node = (props: Node = {}): Node => ({
  hasAttribute: (n: string) => Object.prototype.hasOwnProperty.call(props.attrs ?? {}, n),
  getAttribute: (n: string) => props.attrs?.[n] ?? null,
  querySelectorAll: () => props.descendants ?? [],
  ...props,
});
const doc = (opts: { ids?: Record<string, Node>; html?: Node; body?: Node; self?: Node; ngh?: Node[] } = {}) => {
  const body = opts.body ?? node({ children: Object.values(opts.ids ?? {}) });
  return {
    ...(opts.self ?? {}),
    documentElement: opts.html ?? node(),
    body,
    getElementById: (id: string) => opts.ids?.[id] ?? null,
    // Only Angular's whole-page check queries the document itself.
    querySelectorAll: (selector: string) => (selector === '[ngh]' ? opts.ngh ?? [] : []),
  };
};
// An element still waiting for Angular's hydration; `inDefer`: inside an @defer block (ngb).
const pendingHost = (inDefer = false): Node => node({ attrs: { ngh: '1' }, closest: (s: string) => (s === '[ngb]' && inDefer ? node() : null) });

test('a bare #app or #root is not a framework', () => {
  assert.deepEqual(frameworkState(doc({ ids: { app: node() } }), {}), { status: 'none' });
  assert.deepEqual(frameworkState(doc({ ids: { root: node({ descendants: [node(), node()] }) } }), {}), { status: 'none' });
  assert.deepEqual(frameworkState(doc(), {}), { status: 'none' });
});

test('React keys on a mount point or a descendant mean hydrated, wherever the root is', () => {
  const fiber = node({ __reactFiber$abc: {} });
  assert.deepEqual(frameworkState(doc({ ids: { root: node({ descendants: [node(), fiber] }) } }), {}), { status: 'ready', detector: 'react' });
  assert.deepEqual(frameworkState(doc({ ids: { app: node({ __reactContainer$x: {} }) } }), {}), { status: 'ready', detector: 'react' });
  // No id at all: a body child carries the key (Vite templates mount anywhere).
  assert.deepEqual(frameworkState(doc({ body: node({ children: [node({ __reactContainer$y: {} })] }) }), {}), { status: 'ready', detector: 'react' });
  // App Router hydrates the whole document.
  assert.deepEqual(frameworkState(doc({ self: { __reactContainer$z: {} } as Node }), {}), { status: 'ready', detector: 'react' });
});

test('Next fingerprints without React keys mean "wait"', () => {
  assert.deepEqual(frameworkState(doc({ ids: { __next: node(), __NEXT_DATA__: node() } }), {}),
    { status: 'waiting', detector: 'react', fingerprint: '__NEXT_DATA__' });
  assert.deepEqual(frameworkState(doc(), { __next_f: [] }), { status: 'waiting', detector: 'react', fingerprint: 'self.__next_f' });
});

test('Vue: __vue_app__ means hydrated; Nuxt fingerprints alone mean "wait"', () => {
  assert.deepEqual(frameworkState(doc({ ids: { app: node({ __vue_app__: {} }) } }), {}), { status: 'ready', detector: 'vue' });
  assert.deepEqual(frameworkState(doc({ ids: { __nuxt: node() } }), { __NUXT__: {} }), { status: 'waiting', detector: 'vue', fingerprint: '__NUXT__' });
  assert.deepEqual(frameworkState(doc({ ids: { __NUXT_DATA__: node() } }), {}), { status: 'waiting', detector: 'vue', fingerprint: '__NUXT_DATA__' });
});

test('nuxt-delay-hydration holds a mounted app back until its promise settles', async () => {
  let release!: () => void;
  const delay = new Promise<void>((r) => { release = r; });
  const w = { _$delayHydration: delay };
  const d = doc({ ids: { __nuxt: node({ __vue_app__: {} }) } });
  assert.deepEqual(frameworkState(d, w), { status: 'waiting', detector: 'vue', fingerprint: 'nuxt-delay-hydration' });
  release();
  await delay;
  await Promise.resolve();
  assert.deepEqual(frameworkState(d, w), { status: 'ready', detector: 'vue' });
});

test('the explicit attribute wins over fingerprints, both ways', () => {
  const pending = doc({ html: node({ attrs: { 'data-hydrated': 'false' } }), ids: { root: node({ __reactContainer$x: {} }) } });
  assert.deepEqual(frameworkState(pending, {}), { status: 'waiting', detector: 'data-attribute', fingerprint: 'data-hydrated="false"' });
  const ready = doc({ body: node({ attrs: { 'data-playnium-ready': '' } }) });
  assert.deepEqual(frameworkState(ready, { __NUXT__: {} }), { status: 'ready', detector: 'data-attribute' });
});

test('window.__NEXT_DATA__ and a declared-false attribute on <body> mean "wait"', () => {
  assert.deepEqual(frameworkState(doc(), { __NEXT_DATA__: {} }), { status: 'waiting', detector: 'react', fingerprint: '__NEXT_DATA__' });
  assert.deepEqual(frameworkState(doc({ body: node({ attrs: { 'data-playnium-ready': 'false' } }) }), {}),
    { status: 'waiting', detector: 'data-attribute', fingerprint: 'data-playnium-ready="false"' });
});

test('on a Next page only its own root counts: a React widget elsewhere is not the app', () => {
  const widget = node({ __reactContainer$w: {} });
  const next = node({ descendants: [node()] });
  const page = doc({ ids: { __next: next, __NEXT_DATA__: node() }, body: node({ children: [next, widget] }) });
  assert.deepEqual(frameworkState(page, {}), { status: 'waiting', detector: 'react', fingerprint: '__NEXT_DATA__' });
  // The app hydrates: a fiber key appears under #__next.
  const hydrated = node({ descendants: [node({ __reactFiber$a: {} })] });
  const after = doc({ ids: { __next: hydrated, __NEXT_DATA__: node() }, body: node({ children: [hydrated, widget] }) });
  assert.deepEqual(frameworkState(after, {}), { status: 'ready', detector: 'react' });
  // App Router: no #__next, React hydrates <html> itself.
  assert.deepEqual(frameworkState(doc({ html: node({ __reactFiber$h: {} }) }), { __next_f: [] }), { status: 'ready', detector: 'react' });
});

test('on a Nuxt page React keys are ignored until Vue mounts', () => {
  const widget = node({ __reactContainer$w: {} });
  const nuxt = node();
  const page = doc({ ids: { __nuxt: nuxt }, body: node({ children: [nuxt, widget] }) });
  assert.deepEqual(frameworkState(page, { __NUXT__: {} }), { status: 'waiting', detector: 'vue', fingerprint: '__NUXT__' });
  nuxt.__vue_app__ = {};
  assert.deepEqual(frameworkState(page, { __NUXT__: {} }), { status: 'ready', detector: 'vue' });
});

test('a rejected nuxt-delay-hydration promise releases the app too', async () => {
  const delay = Promise.reject(new Error('lazy chunk failed'));
  const w = { _$delayHydration: delay };
  const d = doc({ ids: { __nuxt: node({ __vue_app__: {} }) } });
  assert.equal(frameworkState(d, w).status, 'waiting');
  await delay.catch(() => {});
  await Promise.resolve();
  assert.deepEqual(frameworkState(d, w), { status: 'ready', detector: 'vue' });
});

// M1-S09, whole-page rule (human decision after cold review): every component host carries
// its own ngh until Angular creates that component, routed pages after bootstrap included.
const ngRoot = (attrs: Record<string, string> = {}, created = true) =>
  node({ attrs: { 'ng-version': '22.3.3', ...attrs }, ...(created ? { __ngContext__: 1 } : {}) });

test('Angular: hydrated once no host anywhere still carries ngh and the roots are created', () => {
  assert.deepEqual(frameworkState(doc({ body: node({ children: [node(), ngRoot()] }) }), {}), { status: 'ready', detector: 'angular' });
});

test('Angular: the root hydrated but a routed page has not: wait', () => {
  const page = pendingHost();
  assert.deepEqual(frameworkState(doc({ body: node({ children: [ngRoot()] }), ngh: [page] }), {}), { status: 'waiting', detector: 'angular', fingerprint: 'ngh' });
  // The SSR root itself, before bootstrap.
  const ssr = ngRoot({ ngh: '0', 'ng-server-context': 'ssr' }, false);
  assert.deepEqual(frameworkState(doc({ body: node({ children: [ssr] }), ngh: [ssr] }), {}), { status: 'waiting', detector: 'angular', fingerprint: 'ngh' });
});

test('Angular: ngh inside an @defer block (ngb) hydrates on its own trigger and does not hold the page', () => {
  assert.deepEqual(frameworkState(doc({ body: node({ children: [ngRoot()] }), ngh: [pendingHost(true)] }), {}), { status: 'ready', detector: 'angular' });
});

test('Angular: a root without ngh that Angular has not created yet is waited for', () => {
  // ngSkipHydration (ShadowDom, i18n without i18n hydration) or SSR without hydration: the server
  // rendered ng-version and no ngh. Only __ngContext__, set when Angular creates the host, says done.
  assert.deepEqual(frameworkState(doc({ body: node({ children: [ngRoot({ ngSkipHydration: '' }, false)] }) }), {}),
    { status: 'waiting', detector: 'angular', fingerprint: 'ng-version' });
  // A created widget does not stand in for an app root that is still waiting.
  assert.deepEqual(frameworkState(doc({ ids: { root: ngRoot() }, body: node({ children: [ngRoot({}, false)] }) }), {}),
    { status: 'waiting', detector: 'angular', fingerprint: 'ng-version' });
});

test('Angular: a pending page wins over a React widget, and id roots count', () => {
  const widget = node({ __reactContainer$w: {} });
  assert.deepEqual(frameworkState(doc({ body: node({ children: [widget, ngRoot()] }), ngh: [pendingHost()] }), {}),
    { status: 'waiting', detector: 'angular', fingerprint: 'ngh' });
  assert.deepEqual(frameworkState(doc({ ids: { app: ngRoot() } }), {}), { status: 'ready', detector: 'angular' });
});

test('Angular: ngh without any ng-version root is not an Angular app', () => {
  assert.deepEqual(frameworkState(doc({ body: node({ children: [node({ attrs: { ngh: '0' } })] }), ngh: [pendingHost()] }), {}), { status: 'none' });
});

test('SvelteKit has no detector: its global alone is not a fingerprint (M1-S09, decision B)', () => {
  assert.deepEqual(frameworkState(doc({ body: node({ children: [node()] }) }), { __sveltekit_1x2y3z: { base: '' } }), { status: 'none' });
});

test('on a Next or Nuxt page an ng-version element is not the app', () => {
  const ng = node({ attrs: { 'ng-version': '22.3.3' } });
  assert.deepEqual(frameworkState(doc({ ids: { __next: node(), __NEXT_DATA__: node() }, body: node({ children: [ng] }) }), {}),
    { status: 'waiting', detector: 'react', fingerprint: '__NEXT_DATA__' });
});

test('scan caps: 20 body children, 200 descendants per root', () => {
  const late = Array.from({ length: 20 }, () => node());
  assert.deepEqual(frameworkState(doc({ body: node({ children: [...late, node({ __reactContainer$x: {} })] }) }), {}), { status: 'none' });
  const deep = [...Array.from({ length: 200 }, () => node()), node({ __reactFiber$x: {} })];
  assert.deepEqual(frameworkState(doc({ ids: { root: node({ descendants: deep }) }, body: node({ children: [] }) }), {}), { status: 'none' });
});

test('odd nodes never throw', () => {
  const hostile = new Proxy({}, { ownKeys: () => { throw new Error('no'); } });
  assert.deepEqual(frameworkState(doc({ ids: { root: hostile as Node } }), {}), { status: 'none' });
});

// --- X-S08: selective hydration. React's SSR wraps each Suspense boundary in <!--$--> …
// <!--/$--> (<!--$?--> while streaming, <!--$!--> for a client render). The markers keep their
// fiber key either way; an element between them has none until its boundary hydrates.
type Sib = Node & { nodeType: number; data?: string; nextSibling?: Sib | null };
const el = (hydrated: boolean): Sib => ({ nodeType: 1, ...(hydrated ? { __reactFiber$k: {} } : {}) } as Sib);
const text = (): Sib => ({ nodeType: 3, data: 'x' } as Sib);
const cm = (data: string): Sib => ({ nodeType: 8, data, __reactFiber$k: {} } as Sib);
/** Siblings in order; the root's tree walker yields every comment among them. */
const reactRoot = (siblings: Sib[], key = '__reactContainer$r'): Node => {
  siblings.forEach((s, i) => { s.nextSibling = siblings[i + 1] ?? null; });
  return node({ [key]: {}, comments: siblings.filter((s) => s.nodeType === 8) });
};
const walkerDoc = (opts: Parameters<typeof doc>[0]) => ({
  ...doc(opts),
  createTreeWalker: (root: Node, what: number) => {
    assert.equal(what, 128, 'comments only (NodeFilter.SHOW_COMMENT)');
    const list = (root.comments as Sib[] | undefined) ?? [];
    let i = 0;
    return { nextNode: () => list[i++] ?? null };
  },
});
const DEHYDRATED = { status: 'waiting', detector: 'react', fingerprint: 'dehydrated Suspense boundary' };

test('X-S08: a hydrated root with a dehydrated Suspense boundary is still waiting', () => {
  const root = reactRoot([el(true), cm('$'), el(false), text(), cm('/$'), el(true)]);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root } }), {}), DEHYDRATED);
});

test('X-S08: once every element in every boundary has its fiber, the page is hydrated', () => {
  const root = reactRoot([cm('$'), el(true), text(), cm('/$'), cm('$'), el(true), cm('/$')]);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root } }), {}), { status: 'ready', detector: 'react' });
});

test('X-S08: a text-only boundary, or an element after the boundary ends, does not hold the page', () => {
  // A non-React node after <!--/$--> (a widget injected next to the boundary) is not the boundary's.
  const root = reactRoot([cm('$'), text(), cm('/$'), el(false)]);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root } }), {}), { status: 'ready', detector: 'react' });
});

test('X-S08: nested boundaries are matched by depth; streaming and client-render markers count', () => {
  const nested = reactRoot([cm('$'), el(true), cm('$'), el(false), cm('/$'), el(true), cm('/$')]);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: nested } }), {}), DEHYDRATED);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm('$?'), el(false), cm('/$')]) } }), {}), DEHYDRATED);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm('$!'), el(false), cm('/$')]) } }), {}), DEHYDRATED);
  // Not React's: other comments are ignored.
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm(' build 42 '), el(false)]) } }), {}), { status: 'ready', detector: 'react' });
});

test('X-S08: the App Router hydrates the document; its boundaries are checked from <html>', () => {
  const html = reactRoot([cm('$'), el(false), cm('/$')], '__reactFiber$h');
  assert.deepEqual(frameworkState(walkerDoc({ html, self: { __reactContainer$z: {} } as Node }), {}), DEHYDRATED);
  assert.deepEqual(frameworkState(walkerDoc({ html, ids: { __NEXT_DATA__: node() } }), {}), DEHYDRATED);
});

test('X-S08: a key found on a descendant checks the boundaries under its root', () => {
  const inner = reactRoot([cm('$'), el(false), cm('/$')], '__reactFiber$d');
  const root = node({ descendants: [inner], comments: inner.comments });
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root } }), {}), DEHYDRATED);
});

test('X-S08: without a tree walker the old answer stands (never throws)', () => {
  const root = reactRoot([cm('$'), el(false), cm('/$')]);
  assert.deepEqual(frameworkState(doc({ ids: { root } }), {}), { status: 'ready', detector: 'react' });
});

test('X-S08 review: React\'s exact markers only; $~ (queued) and Activity (&) count', () => {
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm('$~'), el(false), cm('/$')]) } }), {}), DEHYDRATED);
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm('&'), el(false), cm('/&')]) } }), {}),
    { status: 'waiting', detector: 'react', fingerprint: 'dehydrated Activity boundary' });
  // Activity inside Suspense, both hydrated: the depth count crosses kinds, like React's.
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm('$'), cm('&'), el(true), cm('/&'), cm('/$'), el(false)]) } }), {}),
    { status: 'ready', detector: 'react' });
  // Not React's: a comment that only starts with $ (a CVS keyword, another framework's marker).
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([cm('$Revision: 7 $'), el(false)]) } }), {}), { status: 'ready', detector: 'react' });
});

test('X-S08 review: hundreds of text separators do not hide a later dehydrated boundary', () => {
  const separators = Array.from({ length: 800 }, () => cm(' '));
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: reactRoot([...separators, cm('$'), el(false), cm('/$')]) } }), {}), DEHYDRATED);
});

test('X-S08 review: a tree walker that throws keeps the old answer', () => {
  const root = reactRoot([cm('$'), el(false), cm('/$')]);
  const throwing = { ...doc({ ids: { root } }), createTreeWalker: () => ({ nextNode: () => { throw new Error('page overrode it'); } }) };
  assert.deepEqual(frameworkState(throwing, {}), { status: 'ready', detector: 'react' });
  const start = cm('$');
  Object.defineProperty(start, 'nextSibling', { get() { throw new Error('a hostile node'); } });
  const hostile = node({ __reactContainer$r: {}, comments: [start] });
  assert.deepEqual(frameworkState(walkerDoc({ ids: { root: hostile } }), {}), { status: 'ready', detector: 'react' });
});
