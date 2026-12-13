import type { APIRequest, APIRequestContext } from '@playwright/test';
import { createHash } from 'node:crypto';
import { chmodSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AuthExpiryOptions } from './authExpiry.js';

type StorageState = Awaited<ReturnType<APIRequestContext['storageState']>>;

export interface AuthOptions {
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

/** The only role until multi-role support (M1-S03) adds a way to name one. */
export const DEFAULT_ROLE = 'default';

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
const sessions = new WeakMap<AuthOptions['login'], Map<string, Promise<StorageState>>>();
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
  const file = authCachePath(args.dir, DEFAULT_ROLE, args.baseURL);
  let byFile = sessions.get(args.auth.login);
  if (!byFile) sessions.set(args.auth.login, (byFile = new Map()));
  return { byFile, file };
}

async function signIn(args: WorkerSessionArgs): Promise<StorageState> {
  const request = await args.request.newContext({
    baseURL: args.baseURL,
    ignoreHTTPSErrors: args.ignoreHTTPSErrors,
    // Without this a rejected login would be cached as an anonymous session.
    failOnStatusCode: true,
  });
  let state: StorageState;
  try {
    state = (await args.auth.login({ request })) ?? (await request.storageState());
  } catch (error) {
    throw loginFailure(DEFAULT_ROLE, error);
  } finally {
    await request.dispose();
  }
  if (!state.cookies?.length && !state.origins?.length) {
    throw new Error(
      `[playnium] auth: login for role "${DEFAULT_ROLE}" succeeded but left no cookies. ` +
      'If your app keeps its session outside cookies, return a storage state from login().',
    );
  }
  // The session stays in memory only (M1-S16, docs/security.md T-5). Nothing reads a
  // session file yet, so writing one would leave live cookies on disk for no behavior.
  // `writeSessionFile` comes back with the story that adds a reader (M1-S02/S03).
  issued.add(state);
  return state;
}
