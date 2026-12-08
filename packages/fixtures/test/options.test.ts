import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TestInfo } from '@playwright/test';
import { mergeOptions, resolvePlayniumOptions } from '../src/options.js';

// M1-S14: a file-level `test.use({ playnium })` is merged over the suite's value, not swapped in.
type Opts = Record<string, unknown>;
const info = (playnium?: Opts) => ({ project: { use: playnium === undefined ? {} : { playnium } } }) as unknown as TestInfo;

test('nested objects merge key by key, at any depth', () => {
  const suite = { appIdle: { ignore: ['/hb'], quietMs: 250 }, gotoReady: { appIdle: { timeout: 1 } } };
  const file = { appIdle: { quietMs: 400 }, gotoReady: { appIdle: { quietMs: 9 } } };
  assert.deepEqual(mergeOptions<Opts>(suite, file), {
    appIdle: { ignore: ['/hb'], quietMs: 400 },
    gotoReady: { appIdle: { timeout: 1, quietMs: 9 } },
  });
});

test('keys the file does not set keep the suite value', () => {
  const login = async () => {};
  const merged = mergeOptions<Opts>({ auth: { login }, appIdle: { ignore: ['/hb'] } }, { explainStrictMode: false });
  assert.deepEqual(merged, { auth: { login }, appIdle: { ignore: ['/hb'] }, explainStrictMode: false });
  assert.equal((merged.auth as { login: unknown }).login, login);
});

test('arrays replace, never concatenate', () => {
  assert.deepEqual(mergeOptions<Opts>({ appIdle: { ignore: ['/a', '/b'] } }, { appIdle: { ignore: ['/c'] } }), { appIdle: { ignore: ['/c'] } });
  assert.deepEqual(mergeOptions<Opts>({ appIdle: { ignore: ['/a'] } }, { appIdle: { ignore: [] } }), { appIdle: { ignore: [] } });
});

test('an explicit undefined wins, so a file can switch a suite setting off', () => {
  const merged = mergeOptions<Opts>({ auth: { login: async () => {} }, explainStrictMode: false }, { auth: undefined });
  assert.equal(merged.auth, undefined);
  assert.ok(Object.prototype.hasOwnProperty.call(merged, 'auth'));
  assert.equal(merged.explainStrictMode, false);
});

test('non-plain objects replace whole: RegExp, functions, class instances', () => {
  const re = /\/hb/;
  class Custom { a = 1; }
  const custom = new Custom();
  const merged = mergeOptions<Opts>({ x: { a: 0, b: 2 }, y: /old/, z: { k: 1 } }, { x: custom, y: re, z: () => {} });
  assert.equal(merged.x, custom);
  assert.equal(merged.y, re);
  assert.equal(typeof merged.z, 'function');
});

test('the inputs are never mutated', () => {
  const suite = { appIdle: { ignore: ['/hb'] } };
  const file = { appIdle: { quietMs: 1 } };
  mergeOptions<Opts>(suite, file);
  assert.deepEqual(suite, { appIdle: { ignore: ['/hb'] } });
  assert.deepEqual(file, { appIdle: { quietMs: 1 } });
});

test('an own __proto__ key stays a key and pollutes nothing', () => {
  const merged = mergeOptions<Opts>({}, JSON.parse('{"__proto__": {"polluted": true}}') as Opts);
  assert.equal(({} as Opts).polluted, undefined);
  assert.equal(Object.getPrototypeOf(merged), Object.prototype);
  assert.ok(Object.prototype.hasOwnProperty.call(merged, '__proto__'));
});

test('resolve: no file override returns the project object itself', () => {
  const suite = { appIdle: { ignore: ['/hb'] } };
  assert.equal(resolvePlayniumOptions(suite, info(suite)), suite);
});

test('resolve: a file value merges over the project value', () => {
  const suite = { appIdle: { ignore: ['/hb'] }, auth: { login: async () => {} } };
  const resolved = resolvePlayniumOptions<Opts>({ explainStrictMode: false }, info(suite));
  assert.deepEqual(Object.keys(resolved).sort(), ['appIdle', 'auth', 'explainStrictMode']);
});

test('resolve: no suite value, or no value at all', () => {
  assert.deepEqual(resolvePlayniumOptions<Opts>({ a: 1 }, info()), { a: 1 });
  assert.deepEqual(resolvePlayniumOptions<Opts>(undefined, info()), {});
  assert.deepEqual(resolvePlayniumOptions<Opts>(undefined, info({ a: 1 })), { a: 1 });
});
