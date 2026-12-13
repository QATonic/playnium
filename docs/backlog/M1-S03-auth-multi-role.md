---
id: M1-S03
title: authProvider — multi-role pool and per-test role selection
module: 1
epic: auth
status: in-progress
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

- [ ] Demo server supports roles `admin` and `user` with different `/dashboard` content
- [ ] `playnium.spec.ts`: one test asserts admin content, one asserts user content, one uses both in the same test via `authAs`
- [ ] A test that calls `/api/logout` does not affect the next test in the same worker (cache invalidated for that role only)
- [ ] Role names are validated against `auth.roles` at fixture setup; unknown role → clear error listing known roles
- [ ] README: role matrix example; Limits: roles share one browser per worker (contexts are isolated, the process is not)
- [ ] `pnpm gate` green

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
