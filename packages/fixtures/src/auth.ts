import type { APIRequest, APIRequestContext } from '@playwright/test';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

type StorageState = Awaited<ReturnType<APIRequestContext['storageState']>>;

export interface AuthOptions {
  /**
   * Sign in once per worker. Use `request` (bound to the suite's `baseURL`, throws on a
   * 4xx/5xx response) to call your login API; the cookies it receives are reused by every
   * test in the worker. Return a storage state yourself if the session lives elsewhere
   * (e.g. a token your app keeps in localStorage).
   */
  login: (args: { request: APIRequestContext }) => Promise<StorageState | void>;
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
  /** `.playnium/auth` next to the Playwright config. */
  dir: string;
  baseURL: string | undefined;
  ignoreHTTPSErrors: boolean | undefined;
}

// Module state lives as long as the worker process, which is exactly "once per worker".
// Keyed by the login function first: two suites with different logins must not share a session.
const sessions = new WeakMap<AuthOptions['login'], Map<string, Promise<StorageState>>>();

/**
 * The signed-in storage state for this worker, running `login` on first use. A failed
 * login is remembered too: the rest of the worker's tests fail fast instead of retrying.
 */
export function workerSession(args: WorkerSessionArgs): Promise<StorageState> {
  const file = authCachePath(args.dir, DEFAULT_ROLE, args.baseURL);
  let byFile = sessions.get(args.auth.login);
  if (!byFile) sessions.set(args.auth.login, (byFile = new Map()));
  let session = byFile.get(file);
  if (!session) byFile.set(file, (session = signIn(args, file)));
  return session;
}

async function signIn(args: WorkerSessionArgs, file: string): Promise<StorageState> {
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
  // Nothing reads the file yet, so a read-only checkout or a rename that loses a race with
  // another worker must not fail tests that already have a good session in memory.
  try {
    mkdirSync(args.dir, { recursive: true, mode: 0o700 });
    writeSessionFile(file, state);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? 'unknown error';
    console.warn(`[playnium] auth: could not write the session file under ${args.dir} (${code}); continuing with the in-memory session.`);
  }
  return state;
}
