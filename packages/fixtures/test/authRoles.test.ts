import { test } from 'node:test';
import assert from 'node:assert/strict';
import { forgetWorkerSession, requireRole, resolveRoles, selectedRole, stillSignedIn, workerSession, type AuthOptions, type WorkerSessionArgs } from '../src/auth.js';

// M1-S03: named roles, the test's role, and per-role invalidation after a sign-out.
const login = async () => {};
const other = async () => {};

test('resolveRoles: login alone is the role "default"', () => {
  assert.deepEqual([...resolveRoles({ login }).keys()], ['default']);
  assert.equal(resolveRoles({ login }).get('default')!.login, login);
});

test('resolveRoles: roles alone, and login added as "default" beside them', () => {
  assert.deepEqual([...resolveRoles({ roles: { admin: { login }, user: { login: other } } }).keys()], ['admin', 'user']);
  const both = resolveRoles({ login, expiry: { statuses: [401] }, roles: { admin: { login: other } } });
  assert.deepEqual([...both.keys()], ['admin', 'default']);
  assert.deepEqual(both.get('default')!.expiry, { statuses: [401] });
});

test('resolveRoles: roles.default together with login is ambiguous', () => {
  assert.throws(() => resolveRoles({ login, roles: { default: { login: other } } }), /\[playnium\] auth: both auth\.login and auth\.roles\.default are set/);
});

test('resolveRoles: auth.expiry without auth.login is an error, not a silent default', () => {
  assert.throws(() => resolveRoles({ expiry: { statuses: [401] }, roles: { admin: { login } } }),
    /\[playnium\] auth: auth\.expiry applies to auth\.login only; set roles\.<name>\.expiry for a named role/);
});

test('resolveRoles: a role without a login function is an error naming it', () => {
  assert.throws(() => resolveRoles({ roles: { admin: {} as never } }), /\[playnium\] auth: role "admin" has no login function/);
});

test('selectedRole: explicit, the "default" shorthand, or none (signed out)', () => {
  assert.equal(selectedRole({ roles: { admin: { login }, user: { login } }, role: 'admin' }), 'admin');
  assert.equal(selectedRole({ login }), 'default');
  assert.equal(selectedRole({ roles: { admin: { login } } }), undefined);
  assert.equal(selectedRole(undefined), undefined);
  assert.equal(selectedRole({}), undefined);
});

test('selectedRole and requireRole: an unknown role names the known ones', () => {
  const auth: AuthOptions = { roles: { user: { login }, admin: { login } }, role: 'admn' };
  assert.throws(() => selectedRole(auth), { message: '[playnium] auth: unknown role "admn"; known roles: admin, user' });
  assert.throws(() => requireRole({ roles: { user: { login } } }, 'nope'), { message: '[playnium] auth: unknown role "nope"; known roles: user' });
  assert.throws(() => requireRole(undefined, 'admin'), { message: '[playnium] auth: unknown role "admin"; known roles: none (set playnium.auth.roles)' });
  assert.equal(requireRole({ login }, 'default').login, login);
});

const cookie = (name: string, value: string, domain = 'localhost', path = '/') => ({ name, value, domain, path, expires: -1, httpOnly: true, secure: false, sameSite: 'Lax' as const });
const issued = { cookies: [cookie('session', 'abc'), cookie('csrf', 'x')], origins: [] };

test('stillSignedIn: every issued cookie still there', () => {
  assert.equal(stillSignedIn(issued, [cookie('csrf', 'x'), cookie('session', 'abc'), cookie('theme', 'dark')]), true);
});

test('stillSignedIn: a new value is rotation, not a sign-out', () => {
  // Laravel, Rails and sliding-expiry apps re-issue cookies on every response; forgetting the
  // session for that would cost a login per test. A dead session is M1-S02's to catch.
  assert.equal(stillSignedIn(issued, [cookie('csrf', 'y'), cookie('session', 'other')]), true);
});

test('stillSignedIn: a cleared issued cookie means signed out', () => {
  assert.equal(stillSignedIn(issued, [cookie('csrf', 'x')]), false);
  assert.equal(stillSignedIn(issued, []), false);
  // The same name on another domain or path is another cookie.
  assert.equal(stillSignedIn(issued, [cookie('csrf', 'x'), cookie('session', 'abc', 'other.test')]), false);
});

test('stillSignedIn: a session kept outside cookies cannot be judged, so it counts as signed in', () => {
  assert.equal(stillSignedIn({ cookies: [], origins: [{ origin: 'http://localhost', localStorage: [] }] }, []), true);
});

// A fake APIRequest: login sets the cookies the fake context then reports.
function fakeArgs(auth: AuthOptions, role: string): WorkerSessionArgs & { logins: () => number } {
  let n = 0;
  const request = {
    newContext: async () => ({
      storageState: async () => ({ cookies: [cookie('session', `s${++n}`)], origins: [] }),
      dispose: async () => {},
    }),
  } as unknown as WorkerSessionArgs['request'];
  return { auth, role, request, dir: 'd', baseURL: 'http://localhost', ignoreHTTPSErrors: false, logins: () => n };
}

test('forgetWorkerSession: the next workerSession signs in again, for that role only', async () => {
  const roles = { admin: { login: async () => {} }, user: { login: async () => {} } };
  const user = fakeArgs({ roles }, 'user');
  const admin = fakeArgs({ roles }, 'admin');
  const u1 = await workerSession(user);
  const a1 = await workerSession(admin);
  assert.equal(await workerSession(user), u1); // memoised
  assert.equal(forgetWorkerSession(user, u1), true);
  const u2 = await workerSession(user);
  assert.notEqual(u2, u1);
  assert.equal(await workerSession(admin), a1); // the other role keeps its session
});

test('forgetWorkerSession: a stale state (already renewed) leaves the current session alone', async () => {
  const args = fakeArgs({ roles: { user: { login: async () => {} } } }, 'user');
  const first = await workerSession(args);
  forgetWorkerSession(args, first);
  const second = await workerSession(args);
  assert.equal(forgetWorkerSession(args, first), false);
  assert.equal(await workerSession(args), second);
});
