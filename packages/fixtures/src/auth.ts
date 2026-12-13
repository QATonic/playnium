import type { APIRequest, APIRequestContext } from '@playwright/test';
import { createHash } from 'node:crypto';
import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthExpiryOptions } from './authExpiry.js';

type StorageState = Awaited<ReturnType<APIRequestContext['storageState']>>;

/** One role: how to sign in as it, and how to tell its session has expired. */
export interface AuthRole {
  /**
   * Sign in once per worker. Use `request` (bound to the suite's `baseURL`, throws on a
   * 4xx/5xx response) to call your login API; the cookies it receives are reused by every
   * test in the worker. Return a storage state yourself if the session lives elsewhere
   * (e.g. a token your app keeps in localStorage).
   */
  login: (args: { request: APIRequestContext }) => Promise<StorageState | void>;
  /**
   * When a page navigation shows the session has expired, sign in again once in that test,
   * put the new cookies into the live context and repeat the navigation (M1-S02).
   * Default: statuses `[401, 403]`, no `loginUrlPattern`.
   */
  expiry?: AuthExpiryOptions;
}

export interface AuthOptions {
  /** Shorthand for a single role named `"default"` (see `AuthRole.login`). */
  login?: AuthRole['login'];
  /** Expiry handling for the `login` shorthand role only; a named role sets its own (`roles.<name>.expiry`). */
  expiry?: AuthExpiryOptions;
  /** Named roles, each with its own login, session and expiry handling (M1-S03). */
  roles?: Record<string, AuthRole>;
  /**
   * The role this test signs in as. Default: `"default"` when `login` is set, otherwise
   * none: the test starts signed out.
   */
  role?: string;
}

/** The role name of the `login` shorthand. */
export const DEFAULT_ROLE = 'default';

/** Every role the options define: `roles`, plus `login` as `"default"`. */
export function resolveRoles(auth: AuthOptions | undefined): Map<string, AuthRole> {
  const roles = new Map<string, AuthRole>();
  for (const [name, role] of Object.entries(auth?.roles ?? {})) {
    if (typeof role?.login !== 'function') throw new Error(`[playnium] auth: role "${name}" has no login function`);
    roles.set(name, role);
  }
  if (auth?.expiry && !auth.login) {
    // With roles alone it would apply to none of them, and each would silently get the defaults.
    throw new Error('[playnium] auth: auth.expiry applies to auth.login only; set roles.<name>.expiry for a named role');
  }
  if (auth?.login) {
    if (roles.has(DEFAULT_ROLE)) throw new Error('[playnium] auth: both auth.login and auth.roles.default are set; use one of them');
    roles.set(DEFAULT_ROLE, { login: auth.login, ...(auth.expiry ? { expiry: auth.expiry } : {}) });
  }
  return roles;
}

/** The role a test signs in as, or undefined for a signed-out test. Throws on an unknown role. */
export function selectedRole(auth: AuthOptions | undefined): string | undefined {
  const name = auth?.role ?? (auth?.login ? DEFAULT_ROLE : undefined);
  if (name === undefined) return undefined;
  requireRole(auth, name);
  return name;
}

/** The role called `name`, or an error that lists the roles there are. */
export function requireRole(auth: AuthOptions | undefined, name: string): AuthRole {
  const roles = resolveRoles(auth);
  const role = roles.get(name);
  if (role) return role;
  const known = [...roles.keys()].sort();
  throw new Error(`[playnium] auth: unknown role "${name}"; known roles: ${known.length ? known.join(', ') : 'none (set playnium.auth.roles)'}`);
}

type Cookie = { name: string; value: string; domain: string; path: string };

/**
 * True if every cookie the login issued is still in `current` (same name, domain and path).
 * False after a sign-out that cleared one of them. A new value is not a sign-out: apps that
 * re-issue their cookies on every response would otherwise cost a login per test, and a
 * session that really died is caught by expiry handling (M1-S02). A session kept outside
 * cookies cannot be judged here and counts as signed in.
 */
export function stillSignedIn(issued: { cookies?: Cookie[] }, current: Cookie[]): boolean {
  return (issued.cookies ?? []).every((c) => current.some((x) => x.name === c.name && x.domain === c.domain && x.path === c.path));
}

/** Cache file for a role: `<dir>/<role>-<hash of baseURL>.json`, so two environments never share a session. */
export function authCachePath(dir: string, role: string, baseURL: string | undefined): string {
  const hash = createHash('sha256').update(baseURL ?? '').digest('hex').slice(0, 12);
  return join(dir, `${role}-${hash}.json`);
}

/**
 * One line, so a response body or call log in the original error cannot ride along.
 * The original is deliberately not attached as `cause`: Playwright prints causes in its
 * reporters and records them in traces, which CI uploads.
 */
export function loginFailure(role: string, error: unknown): Error {
  const reason = (error instanceof Error ? error.message : String(error)).trim().split(/\r?\n/)[0] ?? '';
  return new Error(`[playnium] auth: login for role "${role}" failed: ${reason}`);
}

/** Session files hold live cookies: owner-only, and never half-written. */
export function writeSessionFile(file: string, state: StorageState): void {
  const tmp = `${file}.${process.pid}.tmp`;
  // A leftover tmp file could have looser permissions; `wx` refuses to write into one.
  rmSync(tmp, { force: true });
  try {
    writeFileSync(tmp, JSON.stringify(state, null, 2), { mode: 0o600, flag: 'wx' });
    chmodSync(tmp, 0o600); // the mode above is filtered by the process umask on some setups
    renameSync(tmp, file);
  } catch (error) {
    rmSync(tmp, { force: true }); // never leave cookies behind in a stray file
    throw error;
  }
}

export interface WorkerSessionArgs {
  auth: AuthOptions;
  /** The role to sign in as; must be one of `resolveRoles(auth)`. */
  role: string;
  /** Playwright's `playwright.request`. */
  request: APIRequest;
  /**
   * `.playnium/auth` next to the Playwright config. Nothing is written there today; the
   * session's future file path is the memo key, so two baseURLs never share a session.
   */
  dir: string;
  baseURL: string | undefined;
  ignoreHTTPSErrors: boolean | undefined;
}

// Module state lives as long as the worker process, which is exactly "once per worker".
// Keyed by the login function first: two suites with different logins must not share a session.
const sessions = new WeakMap<AuthRole['login'], Map<string, Promise<StorageState>>>();
// The promise each session came from, so a sign-out can drop exactly that memo entry.
const promiseOf = new WeakMap<object, Promise<StorageState>>();
// Every storage state a login produced. The `context` fixture checks its `storageState`
// against this without running `login`, so a test that sets its own `storageState` with
// test.use() never triggers one (M1-S01's opt-out).
const issued = new WeakSet<object>();

/** True if this storage state came from a Playnium login in this worker. */
export function isWorkerSession(state: unknown): state is StorageState {
  return typeof state === 'object' && state !== null && issued.has(state);
}

/**
 * The signed-in storage state for this worker, running `login` on first use. A failed
 * login is remembered too: the rest of the worker's tests fail fast instead of retrying.
 */
export function workerSession(args: WorkerSessionArgs): Promise<StorageState> {
  const { byFile, file } = memo(args);
  let session = byFile.get(file);
  if (!session) byFile.set(file, (session = signIn(args)));
  return session;
}

/**
 * The test signed out (M1-S03): forget `state` so the role's next test signs in again.
 * Only if it is still the role's session: a renewed one is left alone. Returns whether it forgot.
 */
export function forgetWorkerSession(args: WorkerSessionArgs, state: StorageState): boolean {
  const { byFile, file } = memo(args);
  const promise = promiseOf.get(state);
  if (!promise || byFile.get(file) !== promise) return false;
  byFile.delete(file);
  return true;
}

/**
 * The session expired (M1-S02): run `login` again and make the result this worker's session,
 * so later tests start from it too. A failed re-login is remembered like a failed first one.
 */
export function renewWorkerSession(args: WorkerSessionArgs): Promise<StorageState> {
  const { byFile, file } = memo(args);
  const session = signIn(args);
  byFile.set(file, session);
  return session;
}

function memo(args: WorkerSessionArgs) {
  const { login } = requireRole(args.auth, args.role);
  const file = authCachePath(args.dir, args.role, args.baseURL);
  let byFile = sessions.get(login);
  if (!byFile) sessions.set(login, (byFile = new Map()));
  return { byFile, file };
}

function signIn(args: WorkerSessionArgs): Promise<StorageState> {
  const promise = login(args);
  promise.then((state) => promiseOf.set(state, promise), () => {});
  return promise;
}

async function login(args: WorkerSessionArgs): Promise<StorageState> {
  const { login: run } = requireRole(args.auth, args.role);
  const request = await args.request.newContext({
    baseURL: args.baseURL,
    ignoreHTTPSErrors: args.ignoreHTTPSErrors,
    // Without this a rejected login would be cached as an anonymous session.
    failOnStatusCode: true,
  });
  let state: StorageState;
  try {
    state = (await run({ request })) ?? (await request.storageState());
  } catch (error) {
    throw loginFailure(args.role, error);
  } finally {
    await request.dispose();
  }
  if (!state.cookies?.length && !state.origins?.length) {
    throw new Error(
      `[playnium] auth: login for role "${args.role}" succeeded but left no cookies. ` +
      'If your app keeps its session outside cookies, return a storage state from login().',
    );
  }
  // The session stays in memory only (M1-S16, docs/security.md T-5). Nothing reads a
  // session file yet, so writing one would leave live cookies on disk for no behavior.
  // `writeSessionFile` comes back with the story that adds a reader (M1-S02/S03).
  issued.add(state);
  return state;
}
