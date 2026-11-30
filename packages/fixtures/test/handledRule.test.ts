import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { HANDLED_RULE } from '../src/handledRule.js';

// The rule ships as page-side source; load that exact string here (test code only — packages'
// src never evaluates strings, docs/security.md rule 1) and drive it with fake nodes.
type FakeNode = Record<string, unknown> & { nodeType: number; parentNode?: FakeNode | null };
const isHandled = runInNewContext(`${HANDLED_RULE}; isHandled`) as (n: FakeNode, has: (n: FakeNode) => boolean) => boolean;

const doc = (): FakeNode => ({ nodeType: 9, parentNode: null, defaultView: { nodeType: undefined, onclick: () => {} } });
const el = (localName: string, parent: FakeNode | null, props: Record<string, unknown> = {}): FakeNode => ({
  nodeType: 1,
  localName,
  parentNode: parent,
  hasAttribute: (name: string) => Object.prototype.hasOwnProperty.call(props.attrs ?? {}, name),
  ...props,
});
const page = () => {
  const d = doc();
  const html = el('html', d);
  const body = el('body', html);
  return { d, html, body };
};
const listenersOn = (...nodes: FakeNode[]) => (n: FakeNode) => nodes.includes(n);
const none = () => false;

test('a listener on an ancestor handles the click', () => {
  const { body } = page();
  const list = el('ul', body);
  const item = el('li', list);
  assert.equal(isHandled(item, listenersOn(list)), true);
});

test('a listener on the document handles the click (delegation: React 16, jQuery)', () => {
  const { d, body } = page();
  assert.equal(isHandled(el('div', body), listenersOn(d)), true);
});

test('the walk crosses a shadow root to its host', () => {
  const { body } = page();
  const host = el('my-widget', body);
  const root: FakeNode = { nodeType: 11, parentNode: null, host };
  const inner = el('span', root);
  assert.equal(isHandled(inner, listenersOn(host)), true);
  assert.equal(isHandled(inner, none), false);
});

test('slotted content travels through its slot, so a listener inside the shadow tree counts', () => {
  // <x-btn><span>Buy</span></x-btn>, with <div @click><slot></slot></div> in its shadow root.
  const { body } = page();
  const host = el('x-btn', body);
  const root: FakeNode = { nodeType: 11, parentNode: null, host };
  const wrapper = el('div', root);
  const slot = el('slot', wrapper);
  const span = el('span', host, { assignedSlot: slot });
  assert.equal(isHandled(span, listenersOn(wrapper)), true);
  assert.equal(isHandled(span, none), false);
});

test('popover toggles and invoker buttons act natively, with no form and no listener', () => {
  const { body } = page();
  assert.equal(isHandled(el('button', body, { type: 'button', attrs: { popovertarget: 'p' } }), none), true);
  assert.equal(isHandled(el('button', body, { type: 'button', attrs: { commandfor: 'd', command: 'show-modal' } }), none), true);
});

test('an on<type> handler property counts, for every click-type event', () => {
  const { body } = page();
  assert.equal(isHandled(el('div', body, { onclick: () => {} }), none), true);
  assert.equal(isHandled(el('div', body, { onpointerdown: () => {} }), none), true);
  assert.equal(isHandled(el('div', body, { onkeydown: () => {} }), none), false);
});

test('a link with href is handled; one without is not', () => {
  const { body } = page();
  assert.equal(isHandled(el('a', body, { attrs: { href: '/x' } }), none), true);
  assert.equal(isHandled(el('a', body), none), false);
  // A span inside a link: the link's navigation is the default action.
  assert.equal(isHandled(el('span', el('a', body, { attrs: { href: '/x' } })), none), true);
});

test('a submit button inside a form is handled; outside a form, or type=button, it is not', () => {
  const { body } = page();
  const form = el('form', body);
  assert.equal(isHandled(el('button', form, { type: 'submit', form }), none), true);
  assert.equal(isHandled(el('button', body, { type: 'submit', form: null }), none), false);
  assert.equal(isHandled(el('button', form, { type: 'button', form }), none), false);
  assert.equal(isHandled(el('input', form, { type: 'submit', form }), none), true);
  assert.equal(isHandled(el('input', body, { type: 'button' }), none), false);
});

test('form controls, labels with a control, summary and editable content act natively', () => {
  const { body } = page();
  assert.equal(isHandled(el('input', body, { type: 'checkbox' }), none), true);
  assert.equal(isHandled(el('input', body, { type: 'radio' }), none), true);
  assert.equal(isHandled(el('input', body, { type: 'hidden' }), none), false);
  assert.equal(isHandled(el('select', body), none), true);
  assert.equal(isHandled(el('label', body, { control: {} }), none), true);
  assert.equal(isHandled(el('label', body, { control: null }), none), false);
  assert.equal(isHandled(el('summary', body), none), true);
  assert.equal(isHandled(el('div', body, { isContentEditable: true }), none), true);
});

test('a plain div with nothing on its path is not handled', () => {
  const { body } = page();
  assert.equal(isHandled(el('div', el('section', body)), none), false);
});

test('window is not on the path: a window-level handler does not make a control look wired', () => {
  // doc() gives the window an onclick; Playwright's own hit-target listeners also live there.
  const { d, body } = page();
  const win = d.defaultView as FakeNode;
  assert.equal(isHandled(el('div', body), listenersOn(win)), false);
});

test('a handler property that throws on read is skipped, not fatal', () => {
  const { body } = page();
  const node = el('div', body);
  Object.defineProperty(node, 'onclick', { get() { throw new Error('nope'); } });
  assert.equal(isHandled(node, none), false);
});
