/**
 * The event gate (docs/testing.md, Layer 2; the same idea as flaky-demo's X-S04 page): with
 * `?key=…` the app hydrates only once the server answers `/api/gate?key=…`, which it holds
 * until a test posts `/api/release?key=…`. A held fetch, not a held <script>: a script would
 * hold the `load` event, and `goto` with it, so plain Playwright would never see the gap.
 * The bundle itself loads with the page, like any SSR app's; only hydration waits.
 */
export function gate(): Promise<boolean> {
  const key = new URLSearchParams(location.search).get('key');
  if (!key) return Promise.resolve(true);
  return fetch(`/api/gate?key=${encodeURIComponent(key)}`).then((r) => r.ok);
}
