import type { TestInfo } from '@playwright/test';

/**
 * `playnium` is one object option, and Playwright replaces an option object set with
 * `test.use()` instead of merging it. So `test.use({ playnium: { explainStrictMode: false } })`
 * in a file would drop the suite's `auth` and `appIdle.ignore` (M1-S14). Every fixture reads
 * its settings through `resolvePlayniumOptions` instead: the project's value (config `use`,
 * or the project's own `use`, which replaces it) deep-merged with the value this test sees.
 *
 * Rules: plain objects merge key by key; anything else the file sets replaces the suite's,
 * arrays included; a key set to `undefined` still wins, so a file can switch a setting off.
 */
export function mergeOptions<T>(base: T, override: T): T {
  if (!isPlainObject(base) || !isPlainObject(override)) return override;
  const out: Record<string, unknown> = { ...base };
  for (const key of Object.keys(override)) {
    const value = override[key];
    // Own keys only: `out.__proto__` would read Object.prototype.
    const prev = Object.prototype.hasOwnProperty.call(out, key) ? out[key] : undefined;
    const merged = isPlainObject(prev) && isPlainObject(value) ? mergeOptions(prev, value) : value;
    // defineProperty, not assignment: an own `__proto__` key (from JSON.parse) stays a key.
    Object.defineProperty(out, key, { value: merged, enumerable: true, writable: true, configurable: true });
  }
  return out as T;
}

export function resolvePlayniumOptions<T extends object>(value: T | undefined, testInfo: TestInfo): T {
  const suite = (testInfo.project.use as { playnium?: T }).playnium;
  // No file override: Playwright hands the fixture the project's own object. Returned as is,
  // not copied: callers only read it and must never mutate the result.
  if (value === suite || !suite) return value ?? ({} as T);
  return mergeOptions(suite, value ?? ({} as T));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}
