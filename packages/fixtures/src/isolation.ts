import type { APIRequestContext } from '@playwright/test';
import { randomBytes } from 'node:crypto';

/** A namespace that belongs to one worker process: use it to keep backend data apart. */
export interface Isolation {
  /** `<workerIndex>-<runId>`. The same for every test in this worker, different in every other worker of the same runner process. */
  readonly id: string;
  /** `pw-<id>`. Letters, digits, `-` and `_` only, so it is safe as a header value, tenant name or URL segment. */
  readonly tag: string;
  /** `prefix('order')` → `pw-<id>-order`. For names of the rows this worker creates. */
  prefix(name: string): string;
}

export interface IsolationOptions {
  /** Runs once per worker, before the first test that uses `isolation`. Create the tenant or user here. */
  setup?: (isolation: Isolation, request: APIRequestContext) => Promise<void> | void;
  /** Runs once when the worker shuts down, also after a failed test or a `setup` that threw. Delete what `setup` created. */
  teardown?: (isolation: Isolation, request: APIRequestContext) => Promise<void> | void;
}

const MAX_RUN_ID = 32;
let generated: string | undefined;

/**
 * The run part of the id. Playwright gives workers no run identifier, so it is either
 * `PLAYNIUM_RUN_ID` (the same in every worker of a run) or random per worker process.
 */
export function runId(env: Record<string, string | undefined> = process.env): string {
  const fromEnv = (env.PLAYNIUM_RUN_ID ?? '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, MAX_RUN_ID);
  if (fromEnv) return fromEnv;
  return (generated ??= randomBytes(4).toString('hex'));
}

export function createIsolation(workerIndex: number, run: string): Isolation {
  const id = `${workerIndex}-${run}`;
  const tag = `pw-${id}`;
  return Object.freeze({ id, tag, prefix: (name: string) => `${tag}-${name}` });
}
