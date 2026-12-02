/**
 * Runs in the `api-only` project, whose browser executable does not exist (M1-S15). A test
 * that asks only for `request` must not need a browser just because it imports Playnium's
 * `test`. No naive counterpart: plain Playwright already behaves this way; the bug was ours.
 */
import { test, expect } from '@playnium/fixtures';

test('an API-only test passes without a browser', async ({ request }) => {
  const res = await request.get('/api/heartbeat');
  expect(res.ok()).toBe(true);
  expect(await res.json()).toMatchObject({ ok: true });
});

test('the readiness fixtures that need no page do not launch one either', async ({ playnium, safeClick, isolation }) => {
  // safeClick takes its page from the locator, so asking for it costs nothing.
  expect(typeof safeClick).toBe('function');
  expect(playnium.appIdle?.ignore).toEqual(['/api/heartbeat']);
  expect(isolation.id).toMatch(/^\d+-/);
});

// Guards the project itself: without this, a browser that launches anyway (a wrong path
// that happens to resolve) would make the two cases above prove nothing. Declared with
// test.fail(title, …) because the failure is in fixture setup, before the body runs.
test.fail('a test that asks for a page cannot get one in this project', {
  annotation: { type: 'eval:expected-error', description: /browserType\.launch: Failed to launch chromium because executable doesn't exist/.source },
}, async ({ page }) => {
  await page.goto('/');
});
