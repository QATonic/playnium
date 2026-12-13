---
id: M1-S03
title: authProvider — multi-role pool and per-test role selection
module: 1
epic: auth
status: review
size: M
agent: fixture-author
blocked-by: [M1-S01]
prd: docs/prd/01-readiness.md
---

## Why

Admin/user/guest suites store separate session files and leak state across tests; a
logout test invalidates the shared session (PRD 01, playwrightsolutions.com).

## Scope

`auth.roles: Record<string, Credentials>`; `test.use({ role: 'admin' })` or a per-test
`authAs('admin')` fixture that returns a new context+page for that role. Each role has its
own cache file and its own expiry handling.

## Acceptance criteria

- [x] Demo server supports roles `admin` and `user` with different `/dashboard` content
  (users named `admin-…`; `#role` and an admin-only `#admin-panel`)
- [x] `playnium.spec.ts`: one test asserts admin content, one asserts user content, one uses both in the same test via `authAs`
- [x] A test that calls `/api/logout` does not affect the next test in the same worker (cache invalidated for that role only)
  (serial pair: the next test's first navigation is 200, the role's login count +1, the other role's +0;
  naive: a shared stored session after a logout gets 401)
- [x] Role names are validated against `auth.roles` at fixture setup; unknown role → clear error listing known roles
  (setup failure eval, `authAs('nope')` eval checks the message, unit tests)
- [x] README: role matrix example; Limits: roles share one browser per worker (contexts are isolated, the process is not)
- [x] `pnpm gate` green
  (gate: fixtures 152/0, reporter 147/0, eval 81 expected + 11 naive reasons; stress 243 passed, 33 naive)

## Notes

- **Human decisions (2026-12-13), public API:**
  - Roles: a login per role, `auth.roles: { admin: { login, expiry? }, user: { login } }`.
    `auth.login` stays as shorthand for a role named `"default"`; `roles.default` together
    with `login` is an error.
  - Choosing a role: inside `playnium`, `test.use({ playnium: { auth: { role: 'admin' } } })`
    (deep-merged, M1-S14), not a top-level `role` option. No role and no `login`: the test
    starts signed out.
  - `authAs(role)` returns a `Page` in a new signed-in context (`page.context()` for the
    context), closed by Playnium after the test.
- Credentials stay in the user's login functions; Playnium never sees a password.
- "Each role has its own cache file": sessions stay in memory (M1-S16); each role has its
  own memo entry, keyed like the would-be file (`<role>-<hash of baseURL>`).
- Sign-out detection checks, at the end of each test, that every cookie the role's login set
  is still in the context (`stillSignedIn`, by name, domain and path). A cleared one forgets
  that role's session only, and only if the context still held the role's current session (a
  renewal is tracked per context). A new value is rotation, not a sign-out (cold review: a
  value check would cost Laravel/Rails-style apps a login per test). A server-side logout
  that keeps the cookie falls to M1-S02's expiry handling.
- `auth.expiry` without `auth.login` is an error: with roles alone it would apply to none.
- Role names are only memo keys today (no files, M1-S16); a reader of session files must
  validate them before they become path segments.
- Naive red for `authAs`: a context the test creates inherits the test's stored session, so
  the "admin" page is the user. The setup-failure eval asserts the error text through
  `afterEach` + a passing check (the `test.fail` body never runs).
- `authAs` contexts come from `browser.newContext`; Playwright applies the test's `use`
  context options to them (checked: viewport and locale carry over).
- No-op proof: with the sign-out check disabled, the logout pair's second test gets 401;
  with `authAs` ignoring its role, the both-roles test reads "user" for the admin page.
- Public API: decided above are `roles`, `role` and `authAs`. Also changed, for the PR to
  name: `AuthOptions.login` is now optional, the `AuthRole` type is exported, and the
  top-level `auth.expiry` applies to `auth.login` only.
