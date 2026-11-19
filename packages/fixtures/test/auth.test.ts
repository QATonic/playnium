import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { authCachePath, loginFailure, writeSessionFile } from '../src/auth.js';

test('cache path: same role and baseURL give the same file', () => {
  assert.equal(authCachePath('d', 'default', 'https://a.test'), authCachePath('d', 'default', 'https://a.test'));
});

test('cache path: a different baseURL or role gives a different file', () => {
  const a = authCachePath('d', 'default', 'https://a.test');
  assert.notEqual(a, authCachePath('d', 'default', 'https://b.test'));
  assert.notEqual(a, authCachePath('d', 'default', undefined));
  assert.notEqual(a, authCachePath('d', 'admin', 'https://a.test'));
});

test('cache path: the file name shows the role and never the baseURL', () => {
  const name = basename(authCachePath('d', 'default', 'https://user:secret@a.test'));
  assert.match(name, /^default-[0-9a-f]{12}\.json$/);
});

test('login failure names the role and keeps the status line only', () => {
  const original = new Error('apiRequestContext.post: 401 Unauthorized\nResponse text:\n{"hint":"password was hunter2"}');
  const error = loginFailure('default', original);
  assert.equal(error.message, '[playnium] auth: login for role "default" failed: apiRequestContext.post: 401 Unauthorized');
});

test('login failure: nothing past the first line is reachable from the error', () => {
  // Playwright prints `cause` in reporters and traces, so the original must not be attached.
  const error = loginFailure('default', new Error('401 Unauthorized\nResponse text:\n{"hint":"password was hunter2"}'));
  assert.equal(error.cause, undefined);
  assert.ok(!`${error.stack}`.includes('hunter2'));
  assert.ok(!JSON.stringify(error, Object.getOwnPropertyNames(error)).includes('hunter2'));
});

test('session file: a leftover temp file with loose permissions is replaced, not reused', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-auth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'default-abc.json');
  writeFileSync(`${file}.${process.pid}.tmp`, 'stale', { mode: 0o644 });
  writeSessionFile(file, { cookies: [], origins: [] });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), { cookies: [], origins: [] });
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});

test('session file: valid JSON, owner-only, replaces an older file and leaves no temp file', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'playnium-auth-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'default-abc.json');
  writeFileSync(file, 'old', { mode: 0o644 });
  const state = { cookies: [{ name: 'session', value: 'v', domain: 'a.test', path: '/', expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const }], origins: [] };
  writeSessionFile(file, state);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), state);
  assert.throws(() => statSync(`${file}.${process.pid}.tmp`));
  // Windows has no owner-only mode bits to check.
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
});
